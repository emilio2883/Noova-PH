import { apiError, errorResponse, jsonOk, requireApiContext } from '@/lib/api/http';

type RouteParams = { params: Promise<{ id: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/reservations/:id/cancel — cancela una reserva dentro del plazo y
 * aplica la política de devolución (saldo a favor) — US8, escenario 3.
 */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.reservations.cancel');
  if (!auth.ok) return auth.response;
  const { supabase, requestId } = auth.ctx;
  if (!UUID_RE.test(id)) return apiError(404, 'NOT_FOUND', 'Reserva no encontrada');
  try {
    const cancelled = await supabase.rpc('cancel_reservation', { p_reservation_id: id });
    if (cancelled.error) return errorResponse(cancelled.error);
    return jsonOk({ reservation: cancelled.data }, requestId);
  } catch (error) {
    return errorResponse(error);
  }
}
