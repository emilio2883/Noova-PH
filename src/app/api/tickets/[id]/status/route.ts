import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';

type RouteParams = { params: Promise<{ id: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/tickets/:id/status — admin/staff cambian el estado del ticket
 * (body: { status, note? }); la RPC valida transición, notifica al residente y
 * registra el evento (US7, escenario 2).
 */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.tickets.status');
  if (!auth.ok) return auth.response;
  const { supabase, requestId } = auth.ctx;
  if (!UUID_RE.test(id)) return apiError(404, 'NOT_FOUND', 'Ticket no encontrado');

  const body = await readJsonBody<{ status?: string; note?: string | null }>(request);
  if (!body.ok) return body.response;
  const status = String(body.data.status ?? '').trim();
  if (!['open', 'in_progress', 'resolved', 'closed'].includes(status)) {
    return apiError(400, 'VALIDATION_ERROR', 'Estado inválido');
  }
  const note = typeof body.data.note === 'string' ? body.data.note.trim().slice(0, 500) : null;

  try {
    const updated = await supabase.rpc('ticket_change_status', {
      p_ticket_id: id,
      p_status: status,
      p_note: note,
      p_assign_to_me: true,
    });
    if (updated.error) return errorResponse(updated.error);
    return jsonOk({ ticket: updated.data }, requestId);
  } catch (error) {
    return errorResponse(error);
  }
}
