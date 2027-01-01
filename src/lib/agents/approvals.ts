import type { SupabaseClient } from '@supabase/supabase-js';
import { writeAgentAudit } from '@/lib/agents/audit';
import { dispatchPendingPush } from '@/lib/ops/push';
import {
  canApproveAction,
  type AgentRole,
} from '@/modules/agents/policies';

export type AgentActionStatus =
  | 'pending_approval'
  | 'approved'
  | 'rejected'
  | 'executed'
  | 'failed'
  | 'expired';

export interface AgentActionRow {
  id: string;
  communityId: string;
  conversationId: string | null;
  toolName: string;
  risk: string;
  args: Record<string, unknown>;
  summary: string;
  status: AgentActionStatus;
  requestedByPersonId: string | null;
  requestedByRole: string | null;
  decidedByPersonId: string | null;
  decidedAt: string | null;
  expiresAt: string;
  result: Record<string, unknown> | null;
  error: string | null;
  createdAt: string;
}

interface RawAction {
  id: string;
  community_id: string;
  conversation_id?: string | null;
  tool_name: string;
  risk?: string;
  args?: Record<string, unknown> | null;
  summary?: string;
  status: AgentActionStatus;
  requested_by_person_id?: string | null;
  requested_by_role?: string | null;
  decided_by_person_id?: string | null;
  decided_at?: string | null;
  expires_at: string;
  result?: Record<string, unknown> | null;
  error?: string | null;
  created_at?: string;
}

export function normalizeAgentAction(raw: RawAction): AgentActionRow {
  return {
    id: raw.id,
    communityId: raw.community_id,
    conversationId: raw.conversation_id ?? null,
    toolName: raw.tool_name,
    risk: raw.risk ?? '',
    args: (raw.args ?? {}) as Record<string, unknown>,
    summary: raw.summary ?? '',
    status: raw.status,
    requestedByPersonId: raw.requested_by_person_id ?? null,
    requestedByRole: raw.requested_by_role ?? null,
    decidedByPersonId: raw.decided_by_person_id ?? null,
    decidedAt: raw.decided_at ?? null,
    expiresAt: raw.expires_at,
    result: raw.result ?? null,
    error: raw.error ?? null,
    createdAt: raw.created_at ?? '',
  };
}

export class AgentActionError extends Error {
  constructor(
    readonly code: 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT',
    message: string,
  ) {
    super(message);
    this.name = 'AgentActionError';
  }
}

function mapRpcError(error: { message?: string }): AgentActionError {
  const message = error.message ?? 'Error al decidir la acción';
  if (/FORBIDDEN/i.test(message)) return new AgentActionError('FORBIDDEN', message.replace(/^FORBIDDEN:?\s*/i, ''));
  if (/NOT_FOUND/i.test(message)) return new AgentActionError('NOT_FOUND', message.replace(/^NOT_FOUND:?\s*/i, ''));
  return new AgentActionError('CONFLICT', message.replace(/^CONFLICT:?\s*/i, ''));
}

export interface DecisionActor {
  personId: string | null;
  role: string;
}

export interface DecisionOptions {
  reason?: string | null;
  requestId?: string | null;
}

export interface DecisionResult {
  action: AgentActionRow;
  execution: Record<string, unknown> | null;
}

async function settleExecution(
  service: SupabaseClient,
  action: AgentActionRow,
  actor: DecisionActor,
  result: Record<string, unknown> | null,
  error: string | null,
  requestId: string | null | undefined,
): Promise<AgentActionRow> {
  const completed = await service.rpc('complete_agent_action', {
    p_action_id: action.id,
    p_result: result ?? {},
    p_error: error,
  });
  if (completed.error) throw mapRpcError(completed.error);
  await writeAgentAudit(service, {
    communityId: action.communityId,
    actorType: 'agent',
    actorId: actor.personId ?? 'agent-runtime',
    action: error ? 'agent.action_failed' : 'agent.action_executed',
    entityType: 'agent_action',
    entityId: action.id,
    after: result,
    metadata: { tool: action.toolName, error },
    requestId,
  });
  return {
    ...action,
    status: error ? 'failed' : 'executed',
    result,
    error,
    decidedByPersonId: action.decidedByPersonId ?? actor.personId,
  };
}

/**
 * Aprueba o rechaza una acción propuesta por el agente (FR-047/FR-049): la
 * aprobación es de un solo uso y expira a los 15 minutos; al aprobar se ejecuta
 * el efecto (contabilizar gasto o publicar comunicado) y todo queda auditado.
 */
export async function decideAgentAction(
  service: SupabaseClient,
  actionId: string,
  decision: 'approve' | 'reject',
  actor: DecisionActor,
  options: DecisionOptions = {},
): Promise<DecisionResult> {
  if (!canApproveAction(actor.role)) {
    throw new AgentActionError('FORBIDDEN', 'Tu rol no puede aprobar ni rechazar acciones de agente');
  }

  const decided =
    decision === 'approve'
      ? await service.rpc('approve_agent_action', { p_action_id: actionId })
      : await service.rpc('reject_agent_action', {
          p_action_id: actionId,
          p_reason: options.reason ?? null,
        });
  if (decided.error) throw mapRpcError(decided.error);
  const action = normalizeAgentAction(decided.data as RawAction);
  if (decision === 'approve') {
    if (action.status === 'expired') {
      throw new AgentActionError('CONFLICT', 'La aprobación expiró (vigencia de 15 minutos)');
    }
    if (action.status !== 'approved') {
      throw new AgentActionError('CONFLICT', 'La acción ya fue decidida');
    }
  }

  await writeAgentAudit(service, {
    communityId: action.communityId,
    actorType: 'user',
    actorId: actor.personId ?? `role:${actor.role as AgentRole}`,
    action: decision === 'approve' ? 'agent.action_approved' : 'agent.action_rejected',
    entityType: 'agent_action',
    entityId: action.id,
    metadata: {
      tool: action.toolName,
      summary: action.summary,
      reason: decision === 'reject' ? (options.reason ?? null) : null,
    },
    requestId: options.requestId,
  });

  if (decision === 'reject') return { action, execution: null };

  try {
    if (action.toolName === 'confirm_expense') {
      const draftId = String(action.args.draft_id ?? '');
      const posted = await service.rpc('post_expense_from_draft', { p_draft_id: draftId });
      if (posted.error) throw new Error(posted.error.message);
      const execution = posted.data as Record<string, unknown>;
      const finalAction = await settleExecution(service, action, actor, execution, null, options.requestId);
      return { action: finalAction, execution };
    }
    if (action.toolName === 'publish_announcement') {
      const draftId = String(action.args.draft_id ?? '');
      const published = await service.rpc('publish_announcement', { p_announcement_id: draftId });
      if (published.error) throw new Error(published.error.message);
      // FR-040: despachar el Web Push encolado por la RPC (skipped si no hay VAPID).
      await dispatchPendingPush(service, action.communityId, draftId);
      const execution = published.data as Record<string, unknown>;
      const finalAction = await settleExecution(service, action, actor, execution, null, options.requestId);
      return { action: finalAction, execution };
    }
    const finalAction = await settleExecution(
      service,
      action,
      actor,
      {},
      `Herramienta sin ejecutor de aprobación: ${action.toolName}`,
      options.requestId,
    );
    return { action: finalAction, execution: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Error al ejecutar la acción aprobada';
    const finalAction = await settleExecution(
      service,
      action,
      actor,
      { error: message },
      message.slice(0, 300),
      options.requestId,
    );
    return { action: finalAction, execution: null };
  }
}
