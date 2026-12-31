import { getCommunityMembership } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, requireApiContext } from '@/lib/api/http';
import { AgentActionError, decideAgentAction } from '@/lib/agents/approvals';
import { createServiceClient } from '@/lib/payments/supabase-admin';
import { canApproveAction } from '@/modules/agents/policies';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/agent-actions/:id/reject — rechaza una acción pendiente (body opcional { reason }). */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.agent-actions.reject');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;
  if (!UUID_RE.test(id)) return apiError(404, 'NOT_FOUND', 'Acción no encontrada');

  const lookup = await supabase
    .from('agent_actions')
    .select('id, community_id')
    .eq('id', id)
    .maybeSingle();
  const action = lookup.data as { id: string; community_id: string } | null;
  if (!action) return apiError(404, 'NOT_FOUND', 'Acción no encontrada');

  const membership = await getCommunityMembership(supabase, user.id, action.community_id);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Acción no encontrada');
  if (!canApproveAction(membership.role)) {
    return apiError(403, 'FORBIDDEN', 'Tu rol no puede rechazar acciones de agente');
  }

  const service = createServiceClient();
  if (!service) return apiError(503, 'UNAVAILABLE', 'Falta configurar SUPABASE_SERVICE_ROLE_KEY');

  let reason: string | null = null;
  try {
    const body = (await request.json()) as { reason?: unknown };
    if (typeof body?.reason === 'string' && body.reason.trim().length > 0) {
      reason = body.reason.trim().slice(0, 300);
    }
  } catch {
    reason = null;
  }

  try {
    const result = await decideAgentAction(
      service,
      id,
      'reject',
      { personId: membership.personId, role: membership.role },
      { reason, requestId },
    );
    return jsonOk({ action: result.action }, requestId);
  } catch (error) {
    if (error instanceof AgentActionError) {
      const status = error.code === 'FORBIDDEN' ? 403 : error.code === 'NOT_FOUND' ? 404 : 409;
      return apiError(status, error.code, error.message);
    }
    return errorResponse(error);
  }
}
