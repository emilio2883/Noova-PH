/**
 * Procesador de webhooks de PSP (US3 / FR-027): verifica firma, registra el
 * evento en `psp_events` (idempotente por proveedor + event_id), valida monto y
 * moneda, y aplica el pago con la RPC `apply_payment` (una sola vez).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/payments/supabase-admin';
import { DomainValidationError } from '@/lib/errors';
import { getProvider } from '@/modules/payments/providers/registry';
import {
  ProviderNotConfiguredError,
  WebhookSignatureError,
  type NormalizedPspEvent,
  type PaymentProvider,
} from '@/modules/payments/providers/types';

export interface WebhookOutcome {
  status: number;
  body: Record<string, unknown>;
}

interface IntentRow {
  id: string;
  community_id: string;
  provider: string;
  method: string;
  amount_cents: number | string;
  fee_cents: number | string;
  fee_payer: string;
  charge_cents: number | string;
  net_cents: number | string;
  currency: string;
  status: string;
  provider_ref: string | null;
}

interface EventRow {
  id: string;
  status: string;
  processed_at: string | null;
}

export interface ProcessDeps {
  provider?: PaymentProvider;
  service?: SupabaseClient | null;
}

export async function processPspWebhook(
  providerId: string,
  rawBody: string,
  headers: Record<string, string | undefined>,
  deps: ProcessDeps = {},
): Promise<WebhookOutcome> {
  let provider: PaymentProvider;
  try {
    provider = deps.provider ?? getProvider(providerId);
  } catch (error) {
    if (error instanceof ProviderNotConfiguredError) {
      return { status: 404, body: { ok: false, error: 'Proveedor no disponible' } };
    }
    throw error;
  }

  let event: NormalizedPspEvent;
  try {
    event = await provider.parseWebhook({ headers, rawBody });
  } catch (error) {
    if (error instanceof WebhookSignatureError) {
      return { status: 401, body: { ok: false, error: 'Firma inválida' } };
    }
    if (error instanceof DomainValidationError || error instanceof RangeError) {
      return { status: 400, body: { ok: false, error: 'Evento inválido' } };
    }
    throw error;
  }

  const service = deps.service ?? createServiceClient();
  if (!service) {
    return { status: 503, body: { ok: false, error: 'Supabase service role no configurado' } };
  }

  // Bitácora idempotente: el evento se guarda antes de procesar.
  const found = await service
    .from('psp_events')
    .select('id, status, processed_at')
    .eq('provider', event.provider)
    .eq('event_id', event.eventId)
    .maybeSingle();
  if (found.error) return { status: 500, body: { ok: false, error: 'Error de bitácora' } };
  let eventRow = (found.data as EventRow | null) ?? null;

  if (eventRow?.processed_at) {
    return { status: 200, body: { ok: true, duplicate: true } };
  }
  if (!eventRow) {
    const inserted = await service
      .from('psp_events')
      .insert({
        provider: event.provider,
        event_id: event.eventId,
        type: event.type,
        raw_body: rawBody,
        status: 'received',
      })
      .select('id')
      .single();
    if (inserted.error) {
      const retry = await service
        .from('psp_events')
        .select('id, status, processed_at')
        .eq('provider', event.provider)
        .eq('event_id', event.eventId)
        .maybeSingle();
      eventRow = (retry.data as EventRow | null) ?? null;
      if (!eventRow) return { status: 500, body: { ok: false, error: 'Error de bitácora' } };
      if (eventRow.processed_at) return { status: 200, body: { ok: true, duplicate: true } };
    } else {
      eventRow = { id: (inserted.data as { id: string }).id, status: 'received', processed_at: null };
    }
  }
  const eventRowId = eventRow.id;

  const finish = async (status: string, patch: Record<string, unknown> = {}) => {
    await service
      .from('psp_events')
      .update({ status, processed_at: new Date().toISOString(), ...patch })
      .eq('id', eventRowId);
  };
  const fail = async (message: string) => {
    await service.from('psp_events').update({ status: 'failed', error: message }).eq('id', eventRowId);
  };

  try {
    if (event.type === 'payment.succeeded') {
      const payment = event.payment;
      if (!payment) {
        await finish('ignored', { error: 'Evento sin datos de pago' });
        return { status: 200, body: { ok: true, ignored: true } };
      }
      let intent: IntentRow | null = null;
      if (payment.intentId) {
        const res = await service.from('payment_intents').select('*').eq('id', payment.intentId).maybeSingle();
        intent = (res.data as IntentRow | null) ?? null;
      }
      if (!intent && payment.providerRef) {
        const res = await service
          .from('payment_intents')
          .select('*')
          .eq('provider_ref', payment.providerRef)
          .limit(1)
          .maybeSingle();
        intent = (res.data as IntentRow | null) ?? null;
      }
      if (!intent) {
        await finish('ignored', { error: 'Intento de pago no encontrado' });
        return { status: 200, body: { ok: true, ignored: true } };
      }
      if (
        payment.currency !== intent.currency ||
        payment.amountCents !== Number(intent.charge_cents)
      ) {
        await finish('amount_mismatch', {
          community_id: intent.community_id,
          error: `Esperado ${intent.charge_cents} ${intent.currency}; recibido ${payment.amountCents} ${payment.currency}`,
        });
        return { status: 200, body: { ok: true, mismatch: true } };
      }

      const { data, error } = await service.rpc('apply_payment', {
        p_community_id: intent.community_id,
        p_intent_id: intent.id,
        p_unit_id: null,
        p_provider: event.provider,
        p_method: payment.method ?? intent.method,
        p_provider_ref: payment.providerRef || intent.provider_ref,
        p_amount_cents: payment.amountCents,
        p_idempotency_key: `psp:${event.provider}:${event.eventId}`,
        p_paid_at: payment.paidAt,
      });
      if (error) {
        await fail(error.message);
        return { status: 500, body: { ok: false, error: 'No se pudo aplicar el pago' } };
      }
      await finish('processed', { community_id: intent.community_id });
      // Efectos posteriores al pago (US7–US10): confirmar reservas pagadas y
      // marcar facturas electrónicas saldadas. Best-effort: no rompen el webhook.
      try {
        await service.rpc('sync_reservation_payments', { p_community_id: intent.community_id });
      } catch {
        // sin efecto: se reintenta en el siguiente pago
      }
      try {
        await service.rpc('sync_fiscal_invoice_payments', { p_community_id: intent.community_id });
      } catch {
        // sin efecto: se reintenta en el siguiente pago
      }
      const summary = data as Record<string, unknown>;
      return {
        status: 200,
        body: { ok: true, duplicate: Boolean(summary.replayed), payment: summary },
      };
    }

    if (event.type === 'payment.failed' || event.type === 'payment.expired') {
      let intentId = event.payment?.intentId ?? null;
      if (!intentId && event.payment?.providerRef) {
        const res = await service
          .from('payment_intents')
          .select('id')
          .eq('provider_ref', event.payment.providerRef)
          .limit(1)
          .maybeSingle();
        intentId = (res.data as { id: string } | null)?.id ?? null;
      }
      if (!intentId) {
        await finish('ignored');
        return { status: 200, body: { ok: true, ignored: true } };
      }
      const { data, error } = await service.rpc('mark_payment_intent', {
        p_intent_id: intentId,
        p_status: event.type === 'payment.failed' ? 'failed' : 'expired',
      });
      if (error) {
        await fail(error.message);
        return { status: 500, body: { ok: false, error: 'No se pudo actualizar el intento' } };
      }
      const result = data as { community_id?: string } | null;
      await finish('processed', { community_id: result?.community_id ?? null });
      return { status: 200, body: { ok: true, intent: data } };
    }

    if (event.type === 'refund.succeeded' || event.type === 'chargeback.created') {
      const providerRef = event.payment?.providerRef ?? '';
      const res = await service
        .from('payments')
        .select('id, community_id, status')
        .eq('provider_ref', providerRef)
        .limit(1)
        .maybeSingle();
      const payment = res.data as { id: string; community_id: string; status: string } | null;
      if (!payment) {
        await finish('ignored');
        return { status: 200, body: { ok: true, ignored: true } };
      }
      if (payment.status !== 'succeeded') {
        await finish('processed', { community_id: payment.community_id });
        return { status: 200, body: { ok: true, duplicate: true } };
      }
      const { data, error } = await service.rpc('refund_payment', {
        p_payment_id: payment.id,
        p_reason: event.type,
        p_refund_ref: `${event.provider}:${event.eventId}`,
      });
      if (error) {
        await fail(error.message);
        return { status: 500, body: { ok: false, error: 'No se pudo reembolsar el pago' } };
      }
      await finish('processed', { community_id: payment.community_id });
      return { status: 200, body: { ok: true, refund: data } };
    }

    await finish('ignored');
    return { status: 200, body: { ok: true, ignored: true } };
  } catch (error) {
    await fail(error instanceof Error ? error.message : 'Error inesperado');
    return { status: 500, body: { ok: false, error: 'Error al procesar el webhook' } };
  }
}
