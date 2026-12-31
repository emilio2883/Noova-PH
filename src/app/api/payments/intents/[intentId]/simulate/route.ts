import { apiError, jsonOk, requireApiContext } from '@/lib/api/http';
import { processPspWebhook } from '@/lib/payments/webhook-processor';
import { buildMockWebhook } from '@/modules/payments/providers/mock';
import { isMockPaymentsAllowed } from '@/modules/payments/providers/registry';

type RouteParams = { params: Promise<{ intentId: string }> };

type IntentRow = {
  id: string;
  provider: string;
  method: string;
  status: string;
  provider_ref: string | null;
  charge_cents: number | string;
  fee_cents: number | string;
  currency: string;
};

/**
 * POST /api/payments/intents/:id/simulate — "pagar" en el PSP simulado (mock).
 * Construye un webhook firmado y lo procesa por el MISMO camino que un PSP real:
 * verificación de firma → bitácora → apply_payment.
 */
export async function POST(request: Request, { params }: RouteParams) {
  const { intentId } = await params;
  const auth = await requireApiContext(request, 'api.payments.simulate');
  if (!auth.ok) return auth.response;
  const { supabase, requestId } = auth.ctx;

  if (!isMockPaymentsAllowed()) {
    return apiError(403, 'FORBIDDEN', 'El pago simulado solo está disponible en desarrollo');
  }

  const { data: intentData } = await supabase
    .from('payment_intents')
    .select('id, provider, method, status, provider_ref, charge_cents, fee_cents, currency')
    .eq('id', intentId)
    .maybeSingle();
  if (!intentData) return apiError(404, 'NOT_FOUND', 'Intento de pago no encontrado');
  const intent = intentData as unknown as IntentRow;
  if (intent.provider !== 'mock') {
    return apiError(403, 'FORBIDDEN', 'Este intento pertenece a un PSP real');
  }
  if (intent.status === 'succeeded') {
    return jsonOk({ ok: true, duplicate: true }, requestId);
  }
  if (intent.status === 'expired' || intent.status === 'cancelled') {
    return apiError(409, 'CONFLICT', 'El intento expiró; genera uno nuevo');
  }

  const { rawBody, signature } = buildMockWebhook({
    event_id: `evt_sim_${intentId.slice(0, 8)}_${Date.now().toString(36)}`,
    type: 'payment.succeeded',
    payment: {
      provider_ref: intent.provider_ref ?? '',
      intent_id: intent.id,
      amount_cents: Number(intent.charge_cents),
      fee_cents: Number(intent.fee_cents),
      currency: intent.currency,
      method: intent.method,
      paid_at: new Date().toISOString(),
    },
  });

  const outcome = await processPspWebhook('mock', rawBody, { 'x-mock-signature': signature });
  if (outcome.status >= 400) {
    return apiError(outcome.status >= 500 ? 502 : outcome.status, 'UNAVAILABLE', 'No se pudo procesar el pago simulado');
  }
  return jsonOk(outcome.body, requestId);
}
