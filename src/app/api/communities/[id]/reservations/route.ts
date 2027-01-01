import { getCommunityMembership } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';

type RouteParams = { params: Promise<{ id: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIME_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

/** POST /api/communities/:id/reservations — reserva un área común (US8 / FR-044). */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.reservations.create');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;
  if (!UUID_RE.test(id)) return apiError(400, 'VALIDATION_ERROR', 'Comunidad inválida');

  const membership = await getCommunityMembership(supabase, user.id, id);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');

  const body = await readJsonBody<{
    amenity_id?: string;
    unit_id?: string | null;
    date?: string;
    start_time?: string;
    end_time?: string;
  }>(request);
  if (!body.ok) return body.response;
  const amenityId = String(body.data.amenity_id ?? '').trim();
  const date = String(body.data.date ?? '').trim();
  const startTime = String(body.data.start_time ?? '').trim();
  const endTime = String(body.data.end_time ?? '').trim();
  if (!UUID_RE.test(amenityId)) return apiError(400, 'VALIDATION_ERROR', 'amenity_id inválido');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return apiError(400, 'VALIDATION_ERROR', 'Fecha inválida');
  if (!TIME_RE.test(startTime) || !TIME_RE.test(endTime)) {
    return apiError(400, 'VALIDATION_ERROR', 'Horario inválido (HH:MM)');
  }
  const unitId =
    typeof body.data.unit_id === 'string' && UUID_RE.test(body.data.unit_id) ? body.data.unit_id : null;

  try {
    const created = await supabase.rpc('book_reservation', {
      p_community_id: id,
      p_amenity_id: amenityId,
      p_unit_id: unitId,
      p_date: date,
      p_start_time: startTime,
      p_end_time: endTime,
      p_person_id: null,
    });
    if (created.error) return errorResponse(created.error);
    return jsonOk({ reservation: created.data }, requestId, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
