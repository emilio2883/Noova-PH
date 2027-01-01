import { getCommunityMembership } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';
import { issueInvoiceForCharge } from '@/lib/fiscal/invoices';
import { createServiceClient } from '@/lib/payments/supabase-admin';

type RouteParams = { params: Promise<{ id: string }> };

const ADMIN_ROLES = ['org_admin', 'admin'];

/**
 * POST /api/communities/:id/fiscal-invoices — emite la factura electrónica de
 * un cargo (body: { charge_id }) y la envía al PAC (US10 / FR-053).
 */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.fiscal.issue');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const membership = await getCommunityMembership(supabase, user.id, id);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!ADMIN_ROLES.includes(membership.role)) {
    return apiError(403, 'FORBIDDEN', 'Solo administración puede emitir facturas electrónicas');
  }
  const body = await readJsonBody<{ charge_id?: string }>(request);
  if (!body.ok) return body.response;
  const chargeId = String(body.data.charge_id ?? '').trim();
  if (!chargeId) return apiError(400, 'VALIDATION_ERROR', 'charge_id es obligatorio');

  const service = createServiceClient();
  if (!service) return apiError(503, 'UNAVAILABLE', 'Falta configurar SUPABASE_SERVICE_ROLE_KEY');
  try {
    const result = await issueInvoiceForCharge(service, {
      communityId: id,
      chargeId,
      actorPersonId: membership.personId,
      requestId,
    });
    return jsonOk(
      { invoice: result.invoice, already_existed: result.alreadyExisted },
      requestId,
      result.alreadyExisted ? 200 : 201,
    );
  } catch (error) {
    return errorResponse(error);
  }
}
