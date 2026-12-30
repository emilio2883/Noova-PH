import { getCommunityMembership } from '@/lib/api/community-access';
import {
  apiError,
  errorResponse,
  jsonOk,
  readJsonBody,
  requireApiContext,
} from '@/lib/api/http';
import { isAdminRole } from '@/modules/communities/members';

type RouteParams = { params: Promise<{ id: string; membershipId: string }> };

const ROLES = ['org_admin', 'admin', 'staff', 'board_member', 'owner', 'tenant', 'security'];
const STATUSES = ['invited', 'active', 'suspended', 'revoked'];

type MembershipRow = {
  id: string;
  role: string;
  status: string;
  person_id: string;
};

/** PATCH /api/communities/:id/memberships/:membershipId — cambia rol/estado (admin). */
export async function PATCH(request: Request, { params }: RouteParams) {
  const { id, membershipId } = await params;
  const auth = await requireApiContext(request, 'api.memberships.update');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const actor = await getCommunityMembership(supabase, user.id, id);
  if (!actor) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!isAdminRole(actor.role)) {
    return apiError(403, 'FORBIDDEN', 'Tu rol no permite cambiar membresías');
  }

  const body = await readJsonBody<{ role?: string; status?: string }>(request);
  if (!body.ok) return body.response;

  const updates: { role?: string; status?: string } = {};
  if (body.data.role !== undefined) {
    if (!ROLES.includes(body.data.role)) return apiError(422, 'DOMAIN_RULE', 'Rol inválido');
    updates.role = body.data.role;
  }
  if (body.data.status !== undefined) {
    if (!STATUSES.includes(body.data.status)) {
      return apiError(422, 'DOMAIN_RULE', 'Estado de membresía inválido');
    }
    updates.status = body.data.status;
  }
  if (Object.keys(updates).length === 0) {
    return apiError(400, 'VALIDATION_ERROR', 'Debes indicar role o status');
  }

  const { data: currentData, error: currentError } = await supabase
    .from('memberships')
    .select('id, role, status, person_id')
    .eq('id', membershipId)
    .eq('community_id', id)
    .maybeSingle();
  if (currentError) return errorResponse(currentError);
  const current = currentData as MembershipRow | null;
  if (!current) return apiError(404, 'NOT_FOUND', 'Membresía no encontrada');

  if (
    current.person_id === actor.personId &&
    current.role === 'org_admin' &&
    updates.role !== undefined &&
    updates.role !== 'org_admin'
  ) {
    return apiError(422, 'DOMAIN_RULE', 'No puedes quitarte el rol org_admin a ti mismo');
  }

  const { data, error } = await supabase
    .from('memberships')
    .update(updates)
    .eq('id', membershipId)
    .eq('community_id', id)
    .select('id, role, status, person_id')
    .maybeSingle();
  if (error) return errorResponse(error);
  if (!data) return apiError(403, 'FORBIDDEN', 'No se pudo actualizar la membresía');

  return jsonOk({ membership: data }, requestId);
}
