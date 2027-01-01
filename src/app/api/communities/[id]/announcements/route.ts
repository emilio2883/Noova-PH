import { getCommunityMembership } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';
import { createAnnouncement } from '@/lib/ops/announcements';
import { createServiceClient } from '@/lib/payments/supabase-admin';

type RouteParams = { params: Promise<{ id: string }> };

const WRITE_ROLES = ['org_admin', 'admin', 'staff'];

/** POST /api/communities/:id/announcements — crea (y publica) un comunicado (US9 / FR-041). */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.announcements.create');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const membership = await getCommunityMembership(supabase, user.id, id);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!WRITE_ROLES.includes(membership.role)) {
    return apiError(403, 'FORBIDDEN', 'Solo administración o staff pueden publicar comunicados');
  }
  const body = await readJsonBody<{
    title?: string;
    body?: string;
    priority?: string;
    publish?: boolean;
  }>(request);
  if (!body.ok) return body.response;

  const service = createServiceClient();
  if (!service) return apiError(503, 'UNAVAILABLE', 'Falta configurar SUPABASE_SERVICE_ROLE_KEY');
  try {
    const result = await createAnnouncement(service, {
      communityId: id,
      title: String(body.data.title ?? ''),
      body: String(body.data.body ?? ''),
      priority: body.data.priority === 'urgent' ? 'urgent' : 'normal',
      createdByPersonId: membership.personId,
      publish: body.data.publish !== false,
    });
    return jsonOk({ announcement: result }, requestId, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
