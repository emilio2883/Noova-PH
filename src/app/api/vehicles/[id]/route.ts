import { getCommunityMembership } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, requireApiContext } from '@/lib/api/http';
import { isAdminRole } from '@/modules/communities/members';

type RouteParams = { params: Promise<{ id: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** DELETE /api/vehicles/:id — elimina un vehículo (staff/admin, RLS). */
export async function DELETE(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.vehicles.delete');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;
  if (!UUID_RE.test(id)) return apiError(404, 'NOT_FOUND', 'Vehículo no encontrado');

  const lookup = await supabase.from('vehicles').select('id, community_id').eq('id', id).maybeSingle();
  if (lookup.error) return errorResponse(lookup.error);
  const vehicle = lookup.data as { id: string; community_id: string } | null;
  if (!vehicle) return apiError(404, 'NOT_FOUND', 'Vehículo no encontrado');
  const membership = await getCommunityMembership(supabase, user.id, vehicle.community_id);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Vehículo no encontrado');
  if (!isAdminRole(membership.role)) {
    return apiError(403, 'FORBIDDEN', 'Solo administración o staff pueden eliminar vehículos');
  }
  const { error } = await supabase.from('vehicles').delete().eq('id', id);
  if (error) return errorResponse(error);
  return jsonOk({ deleted: true }, requestId);
}
