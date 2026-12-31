import { getCommunityRole } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';
import { isAdminRole } from '@/modules/communities/members';

type RouteParams = { params: Promise<{ id: string; txId: string }> };

/** POST /api/communities/:id/reconciliations/:txId/confirm — confirma banco ↔ pago. */
export async function POST(request: Request, { params }: RouteParams) {
  const { id, txId } = await params;
  const auth = await requireApiContext(request, 'api.reconciliations.confirm');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const role = await getCommunityRole(supabase, user.id, id);
  if (!role) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!isAdminRole(role)) {
    return apiError(403, 'FORBIDDEN', 'Tu rol no permite confirmar conciliaciones');
  }

  const body = await readJsonBody<{ payment_id?: string }>(request);
  if (!body.ok) return body.response;
  const paymentId = String(body.data.payment_id ?? '').trim();
  if (!paymentId) return apiError(422, 'VALIDATION_ERROR', 'payment_id es obligatorio');

  const { data, error } = await supabase.rpc('confirm_reconciliation', {
    p_community_id: id,
    p_bank_transaction_id: txId,
    p_payment_id: paymentId,
  });
  if (error) return errorResponse(error);
  return jsonOk({ reconciliation: data }, requestId);
}
