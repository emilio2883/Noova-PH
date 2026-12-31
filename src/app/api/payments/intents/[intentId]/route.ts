import { apiError, errorResponse, jsonOk, requireApiContext } from '@/lib/api/http';

type RouteParams = { params: Promise<{ intentId: string }> };

/** GET /api/payments/intents/:id — estado del intento y pago asociado (RLS). */
export async function GET(request: Request, { params }: RouteParams) {
  const { intentId } = await params;
  const auth = await requireApiContext(request, 'api.payments.intents.get');
  if (!auth.ok) return auth.response;
  const { supabase, requestId } = auth.ctx;

  const { data: intentData, error } = await supabase
    .from('payment_intents')
    .select('id, community_id, unit_id, provider, method, amount_cents, fee_cents, fee_payer, charge_cents, net_cents, currency, status, provider_ref, checkout_url, qr_data, expires_at, created_at, units(code)')
    .eq('id', intentId)
    .maybeSingle();
  if (error) return errorResponse(error);
  if (!intentData) return apiError(404, 'NOT_FOUND', 'Intento de pago no encontrado');

  const { data: paymentData } = await supabase
    .from('payments')
    .select('id, status, amount_cents, fee_cents, net_cents, charge_cents, credit_cents, paid_at, receipt_folio, method, provider, allocations:payment_allocations(charge_id, amount_cents, charges(folio, description))')
    .eq('intent_id', intentId)
    .maybeSingle();

  let receipt: { id: string; folio: string } | null = null;
  if (paymentData) {
    const { data: receiptData } = await supabase
      .from('receipts')
      .select('id, folio')
      .eq('payment_id', (paymentData as { id: string }).id)
      .maybeSingle();
    receipt = (receiptData as { id: string; folio: string } | null) ?? null;
  }

  return jsonOk({ intent: intentData, payment: paymentData ?? null, receipt }, requestId);
}
