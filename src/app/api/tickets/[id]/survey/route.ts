import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';

type RouteParams = { params: Promise<{ id: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** POST /api/tickets/:id/survey — el residente responde la encuesta (1–5, FR-043). */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.tickets.survey');
  if (!auth.ok) return auth.response;
  const { supabase, requestId } = auth.ctx;
  if (!UUID_RE.test(id)) return apiError(404, 'NOT_FOUND', 'Ticket no encontrado');

  const body = await readJsonBody<{ score?: number; comment?: string | null }>(request);
  if (!body.ok) return body.response;
  const score = Number(body.data.score);
  if (!Number.isInteger(score) || score < 1 || score > 5) {
    return apiError(400, 'VALIDATION_ERROR', 'La puntuación debe ser un entero de 1 a 5');
  }
  try {
    const result = await supabase.rpc('submit_ticket_survey', {
      p_ticket_id: id,
      p_score: score,
      p_comment: typeof body.data.comment === 'string' ? body.data.comment.trim().slice(0, 500) : null,
    });
    if (result.error) return errorResponse(result.error);
    return jsonOk({ survey: result.data }, requestId);
  } catch (error) {
    return errorResponse(error);
  }
}
