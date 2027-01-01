import { getCommunityMembership } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';
import { issueCreditNote } from '@/lib/fiscal/invoices';
import { createServiceClient } from '@/lib/payments/supabase-admin';

type RouteParams = { params: Promise<{ id: string }> };

const ADMIN_ROLES = ['org_admin', 'admin'];

/** POST /api/fiscal-invoices/:id/credit-note — nota de crédito (body: { reason }) (US10). */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.fiscal.credit_note');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const lookup = await supabase
    .from('fiscal_invoices')
    .select('id, community_id')
    .eq('id', id)
    .maybeSingle();
  const invoice = lookup.data as { id: string; community_id: string } | null;
  if (!invoice) return apiError(404, 'NOT_FOUND', 'Factura no encontrada');

  const membership = await getCommunityMembership(supabase, user.id, invoice.community_id);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Factura no encontrada');
  if (!ADMIN_ROLES.includes(membership.role)) {
    return apiError(403, 'FORBIDDEN', 'Solo administración puede emitir notas de crédito');
  }
  const body = await readJsonBody<{ reason?: string }>(request);
  if (!body.ok) return body.response;
  const reason = String(body.data.reason ?? '').trim();
  if (reason.length < 3) return apiError(400, 'VALIDATION_ERROR', 'El motivo es obligatorio');

  const service = createServiceClient();
  if (!service) return apiError(503, 'UNAVAILABLE', 'Falta configurar SUPABASE_SERVICE_ROLE_KEY');
  try {
    const result = await issueCreditNote(service, {
      communityId: invoice.community_id,
      invoiceId: id,
      reason: reason.slice(0, 300),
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
