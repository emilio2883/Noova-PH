import type { SupabaseClient } from '@supabase/supabase-js';

export interface AgentAuditInput {
  communityId: string;
  actorType?: 'user' | 'agent' | 'system';
  actorId: string;
  action: string;
  entityType: string;
  entityId: string;
  after?: unknown;
  metadata?: Record<string, unknown>;
  requestId?: string | null;
}

/**
 * Escribe un evento en `audit_log` (append-only, Art. III/FR-048) con el
 * cliente de servicio. Los agentes nunca saltan la auditoría.
 */
export async function writeAgentAudit(service: SupabaseClient, input: AgentAuditInput): Promise<void> {
  const { error } = await service.from('audit_log').insert({
    community_id: input.communityId,
    actor_type: input.actorType ?? 'agent',
    actor_id: input.actorId.length > 0 ? input.actorId.slice(0, 120) : 'agent',
    action: input.action,
    entity_type: input.entityType,
    entity_id: input.entityId.slice(0, 200),
    after: input.after ?? null,
    metadata: input.metadata ?? {},
    request_id: input.requestId ?? null,
  });
  if (error) throw new Error(`audit_log: ${error.message}`);
}
