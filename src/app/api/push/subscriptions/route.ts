import { getCommunityMembership } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';

/**
 * POST /api/push/subscriptions — registra (upsert) la suscripción Web Push del
 * usuario autenticado para una PH (FR-040).
 */
export async function POST(request: Request) {
  const auth = await requireApiContext(request, 'api.push.subscribe');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;
  const body = await readJsonBody<{
    community_id?: string;
    endpoint?: string;
    keys?: { p256dh?: string; auth?: string };
  }>(request);
  if (!body.ok) return body.response;
  const communityId = String(body.data.community_id ?? '').trim();
  const endpoint = String(body.data.endpoint ?? '').trim();
  const p256dh = String(body.data.keys?.p256dh ?? '').trim();
  const authKey = String(body.data.keys?.auth ?? '').trim();
  if (!communityId) return apiError(400, 'VALIDATION_ERROR', 'community_id es obligatorio');
  if (!endpoint.startsWith('https://') || endpoint.length > 1000) {
    return apiError(400, 'VALIDATION_ERROR', 'endpoint inválido');
  }
  if (!p256dh || !authKey) return apiError(400, 'VALIDATION_ERROR', 'Claves de suscripción incompletas');

  const membership = await getCommunityMembership(supabase, user.id, communityId);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');

  const { data, error } = await supabase
    .from('push_subscriptions')
    .upsert(
      {
        community_id: communityId,
        person_id: membership.personId,
        endpoint,
        p256dh: p256dh.slice(0, 400),
        auth: authKey.slice(0, 200),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'person_id,endpoint' },
    )
    .select('id, endpoint')
    .single();
  if (error) return errorResponse(error);
  return jsonOk({ subscription: data }, requestId, 201);
}

/** DELETE /api/push/subscriptions — elimina la suscripción del usuario (body: { endpoint }). */
export async function DELETE(request: Request) {
  const auth = await requireApiContext(request, 'api.push.unsubscribe');
  if (!auth.ok) return auth.response;
  const { supabase, requestId } = auth.ctx;
  const body = await readJsonBody<{ endpoint?: string }>(request);
  if (!body.ok) return body.response;
  const endpoint = String(body.data.endpoint ?? '').trim();
  if (!endpoint) return apiError(400, 'VALIDATION_ERROR', 'endpoint es obligatorio');
  const { error } = await supabase.from('push_subscriptions').delete().eq('endpoint', endpoint);
  if (error) return errorResponse(error);
  return jsonOk({ deleted: true }, requestId);
}
