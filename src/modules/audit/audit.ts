export type AuditActorType = 'user' | 'agent' | 'system';

export interface AuditEventInput {
  communityId: string;
  actorType: AuditActorType;
  actorId: string;
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  metadata?: Record<string, unknown>;
  requestId?: string;
  occurredAt?: string;
}

export interface AuditEvent {
  readonly id: string;
  readonly communityId: string;
  readonly actorType: AuditActorType;
  readonly actorId: string;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly before: unknown;
  readonly after: unknown;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly requestId: string | null;
  readonly occurredAt: string;
}

function required(value: string, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new RangeError(`audit_log: "${label}" es obligatorio`);
  }
  return value;
}

/**
 * Bitácora append-only en memoria. Replica la semántica de `public.audit_log`:
 * solo se agregan eventos; no hay update ni delete (Art. III y VIII).
 */
export class InMemoryAuditLog {
  readonly #events: AuditEvent[] = [];
  #sequence = 0;

  append(input: AuditEventInput): AuditEvent {
    if (!['user', 'agent', 'system'].includes(input.actorType)) {
      throw new RangeError(`audit_log: actorType inválido (${String(input.actorType)})`);
    }
    this.#sequence += 1;
    const event: AuditEvent = Object.freeze({
      id: `aud_${String(this.#sequence).padStart(6, '0')}`,
      communityId: required(input.communityId, 'communityId'),
      actorType: input.actorType,
      actorId: required(input.actorId, 'actorId'),
      action: required(input.action, 'action'),
      entityType: required(input.entityType, 'entityType'),
      entityId: required(input.entityId, 'entityId'),
      before: input.before ?? null,
      after: input.after ?? null,
      metadata: Object.freeze({ ...(input.metadata ?? {}) }),
      requestId: input.requestId ?? null,
      occurredAt: input.occurredAt ?? new Date().toISOString(),
    });
    this.#events.push(event);
    return event;
  }

  forCommunity(communityId: string): readonly AuditEvent[] {
    return this.#events.filter((event) => event.communityId === communityId);
  }

  count(): number {
    return this.#events.length;
  }
}

/** Traduce un evento al row que espera `public.audit_log` (vía RPC `write_audit`). */
export function toAuditRow(event: AuditEvent) {
  return {
    community_id: event.communityId,
    actor_type: event.actorType,
    actor_id: event.actorId,
    action: event.action,
    entity_type: event.entityType,
    entity_id: event.entityId,
    before: event.before,
    after: event.after,
    metadata: event.metadata,
    request_id: event.requestId,
    created_at: event.occurredAt,
  };
}
