import { getCommunityMembership } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';
import { DomainValidationError } from '@/lib/errors';
import { satisfiesSchedule, validateScheduleInput } from '@/lib/agents/schedule-guard';

/**
 * PATCH /api/agent-settings — pausa, crédito mensual y horario de atención de
 * los agentes de una PH (FR-049/FR-050). Solo administración o staff.
 */
export async function PATCH(request: Request) {
  const auth = await requireApiContext(request, 'api.agent_settings.update');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const body = await readJsonBody<{
    community_id?: string;
    paused?: boolean;
    monthly_credit_cents?: number;
    agent_hours_enabled?: boolean;
    agent_hours_start?: number;
    agent_hours_end?: number;
  }>(request);
  if (!body.ok) return body.response;
  const communityId = String(body.data.community_id ?? '').trim();
  if (!communityId) return apiError(400, 'VALIDATION_ERROR', 'community_id es obligatorio');

  const membership = await getCommunityMembership(supabase, user.id, communityId);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!['org_admin', 'admin', 'staff'].includes(membership.role)) {
    return apiError(403, 'FORBIDDEN', 'Solo administración o staff pueden configurar los agentes');
  }

  try {
    const update = validateScheduleInput(body.data);
    if (!satisfiesSchedule(update)) {
      throw new DomainValidationError(
        'agent_hours_end',
        'La hora de fin debe ser mayor que la de inicio (0–24)',
      );
    }
    if (Object.keys(update).length === 0) {
      return apiError(400, 'VALIDATION_ERROR', 'Nada que actualizar');
    }
    const { data, error } = await supabase
      .from('community_ai_settings')
      .update({ ...update, updated_at: new Date().toISOString() })
      .eq('community_id', communityId)
      .select('community_id, paused, monthly_credit_cents, agent_hours_enabled, agent_hours_start, agent_hours_end')
      .maybeSingle();
    if (error) return errorResponse(error);
    if (!data) return apiError(404, 'NOT_FOUND', 'Configuración de agentes no encontrada');
    return jsonOk({ settings: data }, requestId);
  } catch (error) {
    return errorResponse(error);
  }
}
