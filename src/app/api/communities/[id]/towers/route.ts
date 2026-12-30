import { getCommunityRole } from '@/lib/api/community-access';
import {
  apiError,
  errorResponse,
  jsonOk,
  readJsonBody,
  requireApiContext,
} from '@/lib/api/http';
import { validateTowerName } from '@/modules/communities/communities';
import { isAdminRole } from '@/modules/communities/members';

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/communities/:id/towers — crea una torre. */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.towers.create');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const role = await getCommunityRole(supabase, user.id, id);
  if (!role) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!isAdminRole(role)) return apiError(403, 'FORBIDDEN', 'Tu rol no permite crear torres');

  const body = await readJsonBody<{ name?: string }>(request);
  if (!body.ok) return body.response;

  try {
    const name = validateTowerName(body.data.name);
    const { data, error } = await supabase
      .from('towers')
      .insert({ community_id: id, name })
      .select('id, name, sort_order')
      .single();
    if (error) return errorResponse(error);
    return jsonOk({ tower: data }, requestId, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
