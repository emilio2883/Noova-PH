import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';

type RouteParams = { params: Promise<{ id: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** POST /api/events/:id/rsvp — confirma asistencia al evento (US9, escenario 2). */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.events.rsvp');
  if (!auth.ok) return auth.response;
  const { supabase, requestId } = auth.ctx;
  if (!UUID_RE.test(id)) return apiError(404, 'NOT_FOUND', 'Evento no encontrado');
  const body = await readJsonBody<{ response?: string }>(request);
  if (!body.ok) return body.response;
  const response = String(body.data.response ?? '').trim();
  if (!['going', 'not_going'].includes(response)) {
    return apiError(400, 'VALIDATION_ERROR', 'Respuesta inválida (going|not_going)');
  }
  try {
    const result = await supabase.rpc('rsvp_event', { p_event_id: id, p_response: response });
    if (result.error) return errorResponse(result.error);
    return jsonOk({ rsvp: result.data }, requestId);
  } catch (error) {
    return errorResponse(error);
  }
}
