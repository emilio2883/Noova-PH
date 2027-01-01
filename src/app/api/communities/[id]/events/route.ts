import { getCommunityMembership } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';

type RouteParams = { params: Promise<{ id: string }> };

const WRITE_ROLES = ['org_admin', 'admin', 'staff'];

/** Convierte 'YYYY-MM-DDTHH:MM' (hora Panamá, UTC-5) o ISO a ISO UTC. */
function parseStartsAt(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed)) {
    const parsed = Date.parse(`${trimmed}:00-05:00`);
    return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
  }
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

/** POST /api/communities/:id/events — publica un evento con RSVP (US9 / FR-041). */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.events.create');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const membership = await getCommunityMembership(supabase, user.id, id);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!WRITE_ROLES.includes(membership.role)) {
    return apiError(403, 'FORBIDDEN', 'Solo administración o staff pueden crear eventos');
  }
  const body = await readJsonBody<{
    title?: string;
    description?: string;
    location?: string | null;
    starts_at?: string;
    ends_at?: string | null;
  }>(request);
  if (!body.ok) return body.response;
  const title = String(body.data.title ?? '').trim();
  const description = String(body.data.description ?? '').trim();
  const startsAt = parseStartsAt(String(body.data.starts_at ?? ''));
  if (title.length < 3) return apiError(400, 'VALIDATION_ERROR', 'El título es obligatorio');
  if (!startsAt) return apiError(400, 'VALIDATION_ERROR', 'Fecha y hora inválidas');
  let endsAt: string | null = null;
  if (typeof body.data.ends_at === 'string' && body.data.ends_at.trim() !== '') {
    endsAt = parseStartsAt(body.data.ends_at);
    if (!endsAt) return apiError(400, 'VALIDATION_ERROR', 'Fecha de fin inválida');
  }

  const { data, error } = await supabase
    .from('events')
    .insert({
      community_id: id,
      title: title.slice(0, 140),
      description: description.slice(0, 2000),
      location: typeof body.data.location === 'string' ? body.data.location.trim().slice(0, 120) || null : null,
      starts_at: startsAt,
      ends_at: endsAt,
      status: 'published',
      published_at: new Date().toISOString(),
      created_by_person_id: membership.personId,
    })
    .select('id, title, starts_at, location')
    .single();
  if (error) return errorResponse(error);
  return jsonOk({ event: data }, requestId, 201);
}
