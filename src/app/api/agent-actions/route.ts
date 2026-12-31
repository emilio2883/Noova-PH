import { apiError, errorResponse, jsonOk, requireApiContext } from '@/lib/api/http';
import { getCommunityRole } from '@/lib/api/community-access';

const ALLOWED_ROLES = ['org_admin', 'admin', 'staff', 'board_member'];
const STATUSES = ['pending_approval', 'approved', 'rejected', 'executed', 'failed', 'expired'];

/** GET /api/agent-actions?community_id=&status= — acciones propuestas por el agente. */
export async function GET(request: Request) {
  const auth = await requireApiContext(request, 'api.agent-actions.list');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const searchParams = new URL(request.url).searchParams;
  const communityId = (searchParams.get('community_id') ?? '').trim();
  if (!communityId) return apiError(400, 'VALIDATION_ERROR', 'community_id es obligatorio');
  const role = await getCommunityRole(supabase, user.id, communityId);
  if (!role) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!ALLOWED_ROLES.includes(role)) {
    return apiError(403, 'FORBIDDEN', 'Solo administración, staff o junta pueden ver las acciones del agente');
  }

  const status = (searchParams.get('status') ?? '').trim();
  let query = supabase
    .from('agent_actions')
    .select(
      'id, conversation_id, tool_name, risk, args, summary, status, requested_by_person_id, requested_by_role, decided_by_person_id, decided_at, expires_at, result, error, created_at',
    )
    .eq('community_id', communityId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (status) {
    if (!STATUSES.includes(status)) return apiError(400, 'VALIDATION_ERROR', 'status inválido');
    query = query.eq('status', status);
  }
  const { data, error } = await query;
  if (error) return errorResponse(error);
  return jsonOk({ actions: data ?? [] }, requestId);
}
