import { getCommunityMembership } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';
import { isAdminRole } from '@/modules/communities/members';
import { createServiceClient } from '@/lib/payments/supabase-admin';

type RouteParams = { params: Promise<{ id: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface RequestRow {
  id: string;
  community_id: string;
  person_id: string;
  kind: 'export' | 'erasure';
  status: string;
}

/**
 * POST /api/data-requests/:id/resolve — administración resuelve una solicitud
 * de datos (Ley 81/2019). Si es supresión aprobada: borra el usuario de auth
 * (service role) y la RPC anonimiza a la persona.
 */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.data_requests.resolve');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;
  if (!UUID_RE.test(id)) return apiError(404, 'NOT_FOUND', 'Solicitud no encontrada');

  const lookup = await supabase
    .from('data_subject_requests')
    .select('id, community_id, person_id, kind, status')
    .eq('id', id)
    .maybeSingle();
  if (lookup.error) return errorResponse(lookup.error);
  const requestRow = lookup.data as unknown as RequestRow | null;
  if (!requestRow) return apiError(404, 'NOT_FOUND', 'Solicitud no encontrada');

  const membership = await getCommunityMembership(supabase, user.id, requestRow.community_id);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Solicitud no encontrada');
  if (!isAdminRole(membership.role)) {
    return apiError(403, 'FORBIDDEN', 'Solo administración puede resolver solicitudes de datos');
  }

  const body = await readJsonBody<{ decision?: string; note?: string }>(request);
  if (!body.ok) return body.response;
  const decision = String(body.data.decision ?? '').trim();
  if (decision !== 'completed' && decision !== 'rejected') {
    return apiError(400, 'VALIDATION_ERROR', 'decision inválida (completed o rejected)');
  }
  const note = typeof body.data.note === 'string' ? body.data.note.trim().slice(0, 400) : null;

  const service = createServiceClient();
  if (!service) return apiError(503, 'UNAVAILABLE', 'Falta configurar SUPABASE_SERVICE_ROLE_KEY');

  try {
    if (requestRow.kind === 'erasure' && decision === 'completed' && requestRow.status === 'pending') {
      const person = await service
        .from('people')
        .select('auth_user_id')
        .eq('id', requestRow.person_id)
        .maybeSingle();
      const authUserId = (person.data as { auth_user_id: string | null } | null)?.auth_user_id ?? null;
      if (authUserId) {
        // Revoca el acceso al portal: el usuario de auth se elimina y la RPC
        // anonimiza la ficha de la persona.
        await service.auth.admin.deleteUser(authUserId).catch(() => undefined);
      }
    }
    const resolved = await service.rpc('resolve_data_request', {
      p_request_id: id,
      p_decision: decision,
      p_note: note,
    });
    if (resolved.error) return errorResponse(resolved.error);
    return jsonOk({ request: resolved.data }, requestId);
  } catch (error) {
    return errorResponse(error);
  }
}
