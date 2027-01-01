import { apiError, errorResponse, jsonOk, requireApiContext } from '@/lib/api/http';

type RouteParams = { params: Promise<{ id: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** POST /api/announcements/:id/read — acuse de lectura del residente (US9, escenario 1). */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.announcements.read');
  if (!auth.ok) return auth.response;
  const { supabase, requestId } = auth.ctx;
  if (!UUID_RE.test(id)) return apiError(404, 'NOT_FOUND', 'Comunicado no encontrado');
  try {
    const marked = await supabase.rpc('mark_announcement_read', { p_announcement_id: id });
    if (marked.error) return errorResponse(marked.error);
    return jsonOk({ read: marked.data }, requestId);
  } catch (error) {
    return errorResponse(error);
  }
}
