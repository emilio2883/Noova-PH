import { getCommunityMembership } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, requireApiContext } from '@/lib/api/http';

type RouteParams = { params: Promise<{ id: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VIEW_ROLES = ['org_admin', 'admin', 'staff', 'board_member'];

/** GET /api/communities/:id/subscription — plan, prueba, unidades y tarifa (FR-060). */
export async function GET(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.communities.subscription');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;
  if (!UUID_RE.test(id)) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  const membership = await getCommunityMembership(supabase, user.id, id);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!VIEW_ROLES.includes(membership.role)) {
    return apiError(403, 'FORBIDDEN', 'Solo administración o junta pueden ver la suscripción');
  }
  try {
    const { data, error } = await supabase.rpc('community_subscription', { p_community_id: id });
    if (error) return errorResponse(error);
    return jsonOk({ subscription: data }, requestId);
  } catch (error) {
    return errorResponse(error);
  }
}
