import { getCommunityMembership } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';

type RouteParams = { params: Promise<{ id: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** POST /api/communities/:id/tickets — crea un ticket PQRS (US7 / FR-042). */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.tickets.create');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;
  if (!UUID_RE.test(id)) return apiError(400, 'VALIDATION_ERROR', 'Comunidad inválida');

  const membership = await getCommunityMembership(supabase, user.id, id);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');

  const body = await readJsonBody<{
    category?: string;
    description?: string;
    unit_id?: string | null;
    media_url?: string | null;
    priority?: string | null;
  }>(request);
  if (!body.ok) return body.response;
  const category = String(body.data.category ?? '').trim();
  const description = String(body.data.description ?? '').trim();
  if (category.length < 2) return apiError(400, 'VALIDATION_ERROR', 'La categoría es obligatoria');
  if (description.length < 5) {
    return apiError(400, 'VALIDATION_ERROR', 'Describe el problema con al menos 5 caracteres');
  }
  const unitId = typeof body.data.unit_id === 'string' && UUID_RE.test(body.data.unit_id) ? body.data.unit_id : null;
  const priority =
    typeof body.data.priority === 'string' && body.data.priority.trim() !== ''
      ? body.data.priority.trim()
      : null;

  try {
    const created = await supabase.rpc('create_ticket', {
      p_community_id: id,
      p_unit_id: unitId,
      p_person_id: null,
      p_category: category,
      p_description: description.slice(0, 1000),
      p_media_url: typeof body.data.media_url === 'string' ? body.data.media_url : null,
      p_priority: priority,
    });
    if (created.error) return errorResponse(created.error);
    return jsonOk({ ticket: created.data }, requestId, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
