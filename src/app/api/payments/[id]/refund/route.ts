import { getCommunityRole } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';
import { isAdminRole } from '@/modules/communities/members';
import { getProvider } from '@/modules/payments/providers/registry';
import { ProviderNotConfiguredError } from '@/modules/payments/providers/types';

type RouteParams = { params: Promise<{ id: string }> };

type PaymentRow = {
  id: string;
  community_id: string;
  provider: string;
  method: string;
  provider_ref: string;
  amount_cents: number | string;
  status: string;
  receipt_folio: string;
};

/** POST /api/payments/:id/refund — reembolso total (admin, con motivo) + reversión. */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.payments.refund');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId, log } = auth.ctx;

  const { data: paymentData, error: paymentError } = await supabase
    .from('payments')
    .select('id, community_id, provider, method, provider_ref, amount_cents, status, receipt_folio')
    .eq('id', id)
    .maybeSingle();
  if (paymentError) return errorResponse(paymentError);
  if (!paymentData) return apiError(404, 'NOT_FOUND', 'Pago no encontrado');
  const payment = paymentData as unknown as PaymentRow;

  const role = await getCommunityRole(supabase, user.id, payment.community_id);
  if (!role || !isAdminRole(role)) {
    return apiError(403, 'FORBIDDEN', 'Tu rol no permite reembolsar pagos');
  }
  if (payment.status !== 'succeeded') {
    return apiError(409, 'CONFLICT', 'El pago no está vigente para reembolso');
  }

  const body = await readJsonBody<{ reason?: string }>(request);
  if (!body.ok) return body.response;
  const reason =
    typeof body.data.reason === 'string' && body.data.reason.trim() !== ''
      ? body.data.reason.trim().slice(0, 160)
      : 'Reembolso solicitado por administración';

  let providerRefund: Record<string, unknown> | null = null;
  if (payment.provider !== 'manual') {
    try {
      const provider = getProvider(payment.provider);
      const refund = await provider.refund(payment.provider_ref, Number(payment.amount_cents));
      if (refund.status === 'failed') {
        return apiError(502, 'UNAVAILABLE', 'El PSP rechazó el reembolso');
      }
      providerRefund = { ...refund };
    } catch (error) {
      if (error instanceof ProviderNotConfiguredError) {
        return apiError(503, 'UNAVAILABLE', error.message);
      }
      log.warn({ err: error instanceof Error ? error.message : 'refund error' }, 'psp refund failed');
      return apiError(502, 'UNAVAILABLE', 'El PSP no respondió al reembolso');
    }
  }

  const { data, error } = await supabase.rpc('refund_payment', {
    p_payment_id: id,
    p_reason: reason,
    p_refund_ref: providerRefund ? String(providerRefund.refundRef ?? '') : null,
  });
  if (error) return errorResponse(error);

  return jsonOk({ refund: data, provider_refund: providerRefund }, requestId);
}
