import { randomUUID } from 'node:crypto';
import { getCommunityRole } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext, publicOrigin } from '@/lib/api/http';
import { DomainValidationError } from '@/lib/errors';
import { type Currency } from '@/lib/money';
import { outstandingCents, type OpenCharge } from '@/modules/payments/allocation';
import {
  feeForProvider,
  resolveFeePayer,
  validateOnlineMethod,
} from '@/modules/payments/fees';
import { resolveProvider } from '@/modules/payments/providers/registry';
import { ProviderNotConfiguredError } from '@/modules/payments/providers/types';

type UnitRow = { id: string; community_id: string; code: string };
type ChargeRow = {
  id: string;
  due_date: string;
  created_at: string;
  amount_cents: number | string;
  status: string;
};
type IntentRow = {
  id: string;
  community_id: string;
  unit_id: string;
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
  checkout_url: string | null;
  qr_data: string | null;
  expires_at: string;
};

function intentResponse(row: IntentRow, replayed: boolean) {
  return {
    intent: row,
    replayed,
    checkout_url: row.checkout_url,
    qr_data: row.qr_data,
    fee_cents: Number(row.fee_cents),
    charge_cents: Number(row.charge_cents),
    net_cents: Number(row.net_cents),
    fee_payer: row.fee_payer,
  };
}

/**
 * POST /api/payments/intents — crea un intento de pago en línea para una unidad.
 * Body: { unit_id, amount_cents?, charge_ids?, method, fee_payer?, provider? }.
 * La comisión del PSP se calcula y queda visible (FR-026, D3).
 */
export async function POST(request: Request) {
  const auth = await requireApiContext(request, 'api.payments.intents');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId, log } = auth.ctx;

  const body = await readJsonBody<{
    unit_id?: string;
    amount_cents?: number | string;
    charge_ids?: string[];
    method?: string;
    fee_payer?: string;
    provider?: string;
    idempotency_key?: string;
  }>(request);
  if (!body.ok) return body.response;

  try {
    const unitId = String(body.data.unit_id ?? '').trim();
    if (!unitId) throw new DomainValidationError('unit_id', 'La unidad es obligatoria');
    const method = validateOnlineMethod(String(body.data.method ?? ''));
    const requestedFeePayer = body.data.fee_payer;

    // RLS: solo devuelve la unidad si el usuario puede verla.
    const { data: unitData, error: unitError } = await supabase
      .from('units')
      .select('id, community_id, code')
      .eq('id', unitId)
      .maybeSingle();
    if (unitError) return errorResponse(unitError);
    const unit = unitData as unknown as UnitRow | null;
    if (!unit) return apiError(404, 'NOT_FOUND', 'Unidad no encontrada');

    const { data: communityData } = await supabase
      .from('communities')
      .select('name, currency, fee_payer_default')
      .eq('id', unit.community_id)
      .maybeSingle();
    if (!communityData) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
    const community = communityData as unknown as {
      name: string;
      currency: string;
      fee_payer_default?: string | null;
    };
    const currency: Currency = community.currency === 'PAB' ? 'PAB' : 'USD';
    // FR-062: sin preferencia explícita en el intento aplica la política de la PH.
    const feePayer = resolveFeePayer(
      requestedFeePayer,
      community.fee_payer_default === 'resident' ? 'resident' : 'community',
    );

    const idempotencyKey = (
      request.headers.get('idempotency-key') ??
      body.data.idempotency_key ??
      ''
    ).trim();
    if (idempotencyKey) {
      const existing = await supabase
        .from('payment_intents')
        .select('*')
        .eq('community_id', unit.community_id)
        .eq('idempotency_key', idempotencyKey)
        .maybeSingle();
      if (existing.data) {
        return jsonOk(intentResponse(existing.data as unknown as IntentRow, true), requestId);
      }
    }

    // Saldo pendiente real: cargos abiertos/parciales menos pagos vigentes.
    const { data: chargeData, error: chargeError } = await supabase
      .from('charges')
      .select('id, due_date, created_at, amount_cents, status')
      .eq('community_id', unit.community_id)
      .eq('unit_id', unitId)
      .in('status', ['open', 'partial']);
    if (chargeError) return errorResponse(chargeError);
    let charges = (chargeData ?? []) as unknown as ChargeRow[];

    const chargeIds = Array.isArray(body.data.charge_ids)
      ? body.data.charge_ids.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [];
    if (chargeIds.length > 0) {
      const wanted = new Set(chargeIds);
      charges = charges.filter((charge) => wanted.has(charge.id));
      if (charges.length !== wanted.size) {
        throw new DomainValidationError('charge_ids', 'Alguno de los cargos seleccionados no está pendiente');
      }
    }

    const paidByCharge = new Map<string, number>();
    if (charges.length > 0) {
      const { data: allocationData } = await supabase
        .from('payment_allocations')
        .select('charge_id, amount_cents, payments!inner(status)')
        .eq('community_id', unit.community_id)
        .in('charge_id', charges.map((charge) => charge.id))
        .eq('payments.status', 'succeeded');
      for (const row of (allocationData ?? []) as unknown as Array<{
        charge_id: string;
        amount_cents: number | string;
      }>) {
        paidByCharge.set(row.charge_id, (paidByCharge.get(row.charge_id) ?? 0) + Number(row.amount_cents));
      }
    }

    const openCharges: OpenCharge[] = charges.map((charge) => ({
      id: charge.id,
      dueDate: charge.due_date,
      createdAt: charge.created_at,
      amountCents: Number(charge.amount_cents),
      paidCents: paidByCharge.get(charge.id) ?? 0,
      status: charge.status,
    }));
    const outstanding = outstandingCents(openCharges);
    if (outstanding <= 0) {
      throw new DomainValidationError('amountCents', 'La unidad no tiene cargos pendientes de pago');
    }

    const requestedAmount =
      body.data.amount_cents === undefined || body.data.amount_cents === null || body.data.amount_cents === ''
        ? null
        : Number(body.data.amount_cents);
    let amountCents: number;
    if (chargeIds.length > 0 && requestedAmount === null) {
      amountCents = outstanding;
    } else if (requestedAmount !== null) {
      if (!Number.isSafeInteger(requestedAmount) || requestedAmount <= 0) {
        throw new DomainValidationError('amount_cents', 'El monto debe ser un entero positivo en centavos');
      }
      if (requestedAmount > outstanding) {
        throw new DomainValidationError(
          'amount_cents',
          `El monto supera el saldo pendiente (${(outstanding / 100).toFixed(2)})`,
        );
      }
      amountCents = requestedAmount;
    } else {
      amountCents = outstanding;
    }

    const origin = publicOrigin(request);
    let provider;
    try {
      provider = resolveProvider(body.data.provider ?? null, { appUrl: origin });
    } catch (error) {
      if (error instanceof ProviderNotConfiguredError) {
        return apiError(503, 'UNAVAILABLE', error.message);
      }
      throw error;
    }

    const fee = feeForProvider(provider.id, method, amountCents, feePayer);
    const intentId = randomUUID();
    const key = idempotencyKey || `intent:${intentId}`;
    const expiresAt = new Date(Date.now() + 30 * 60_000).toISOString();

    let providerResult;
    try {
      providerResult = await provider.createIntent({
        intentId,
        communityId: unit.community_id,
        unitId,
        amountCents,
        currency,
        description: `Cuota ${unit.code} · ${community.name}`,
        method,
        feePayer,
        returnUrl: `${origin}/pagar/${intentId}`,
        customerEmail: user.email ?? null,
      });
    } catch (error) {
      log.warn({ err: error instanceof Error ? error.message : 'psp error', provider: provider.id }, 'psp createIntent failed');
      return apiError(502, 'UNAVAILABLE', 'El PSP no pudo crear el intento de pago; intenta de nuevo');
    }

    const { data, error } = await supabase.rpc('create_payment_intent', {
      p_id: intentId,
      p_community_id: unit.community_id,
      p_unit_id: unitId,
      p_provider: provider.id,
      p_method: method,
      p_amount_cents: amountCents,
      p_fee_cents: providerResult.feeCents ?? fee.feeCents,
      p_fee_payer: feePayer,
      p_charge_cents: providerResult.chargeCents ?? fee.chargeCents,
      p_net_cents: providerResult.netCents ?? fee.netCents,
      p_currency: currency,
      p_provider_ref: providerResult.providerRef,
      p_checkout_url: providerResult.checkoutUrl,
      p_qr_data: providerResult.qrData,
      p_idempotency_key: key,
      p_expires_at: providerResult.expiresAt ?? expiresAt,
    });
    if (error) return errorResponse(error);
    const result = data as { intent: IntentRow; replayed: boolean };
    return jsonOk(intentResponse(result.intent, Boolean(result.replayed)), requestId, 201);
  } catch (error) {
    return errorResponse(error);
  }
}

/** GET /api/payments/intents?community_id=... — lista intentos recientes (staff o propias unidades). */
export async function GET(request: Request) {
  const auth = await requireApiContext(request, 'api.payments.intents.list');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;
  const communityId = new URL(request.url).searchParams.get('community_id');
  if (!communityId) return apiError(422, 'VALIDATION_ERROR', 'community_id es obligatorio');
  const role = await getCommunityRole(supabase, user.id, communityId);
  if (!role) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');

  const { data, error } = await supabase
    .from('payment_intents')
    .select('id, unit_id, provider, method, amount_cents, fee_cents, charge_cents, net_cents, currency, status, checkout_url, created_at, units(code)')
    .eq('community_id', communityId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) return errorResponse(error);
  return jsonOk({ intents: data ?? [] }, requestId);
}
