import { getCommunityRole } from '@/lib/api/community-access';
import { apiError, errorResponse, requireApiContext } from '@/lib/api/http';
import { buildCsv } from '@/modules/ledger/reports';

type RouteParams = { params: Promise<{ id: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const READ_ROLES = ['org_admin', 'admin', 'staff', 'board_member'];

/** GET /api/events/:id/rsvp-export — lista de asistentes en CSV (US9, escenario 2). */
export async function GET(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.events.export');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;
  if (!UUID_RE.test(id)) return apiError(404, 'NOT_FOUND', 'Evento no encontrado');

  const eventResult = await supabase
    .from('events')
    .select('id, community_id, title')
    .eq('id', id)
    .maybeSingle();
  if (eventResult.error) return errorResponse(eventResult.error);
  const event = eventResult.data as { id: string; community_id: string; title: string } | null;
  if (!event) return apiError(404, 'NOT_FOUND', 'Evento no encontrado');
  const role = await getCommunityRole(supabase, user.id, event.community_id);
  if (!role) return apiError(404, 'NOT_FOUND', 'Evento no encontrado');
  if (!READ_ROLES.includes(role)) {
    return apiError(403, 'FORBIDDEN', 'Solo administración, staff o junta pueden exportar asistentes');
  }

  const rsvpResult = await supabase
    .from('event_rsvps')
    .select('response, updated_at, people(full_name, email), units(code)')
    .eq('event_id', id)
    .order('updated_at', { ascending: true });
  if (rsvpResult.error) return errorResponse(rsvpResult.error);
  const rows = (rsvpResult.data ?? []) as unknown as Array<{
    response: string;
    updated_at: string;
    people: { full_name?: string; email?: string | null } | null;
    units: { code?: string } | null;
  }>;

  const csv = buildCsv(
    ['Nombre', 'Correo', 'Unidad', 'Respuesta', 'Fecha'],
    rows.map((row) => [
      row.people?.full_name ?? '',
      row.people?.email ?? '',
      row.units?.code ?? '',
      row.response === 'going' ? 'Asistiré' : 'No podré',
      row.updated_at.slice(0, 10),
    ]),
  );
  const slug = event.title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 40) || 'evento';
  return new Response(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="asistentes-${slug}.csv"`,
      'x-request-id': requestId,
      'Cache-Control': 'no-store',
    },
  });
}
