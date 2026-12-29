import { describe, expect, it } from 'vitest';
import { InMemoryAuditLog, toAuditRow } from '@/modules/audit/audit';

const base = {
  communityId: 'c1',
  actorType: 'user' as const,
  actorId: 'ana',
  action: 'expense.approved',
  entityType: 'expense',
  entityId: 'G-204',
  before: { status: 'pending_approval' },
  after: { status: 'approved' },
};

describe('audit — bitácora append-only', () => {
  it('agrega eventos inmutables con id secuencial', () => {
    const log = new InMemoryAuditLog();
    const event = log.append({ ...base, metadata: { request_id: 'r-1' } });
    expect(event.id).toBe('aud_000001');
    expect(event.occurredAt).toEqual(expect.any(String));
    expect(Object.isFrozen(event)).toBe(true);
    expect(Object.isFrozen(event.metadata)).toBe(true);
    expect(() => {
      (event as { action: string }).action = 'otra';
    }).toThrow(TypeError);
  });

  it('exige los campos obligatorios', () => {
    const log = new InMemoryAuditLog();
    expect(() => log.append({ ...base, communityId: '  ' })).toThrow(RangeError);
    expect(() => log.append({ ...base, actorId: '' })).toThrow(RangeError);
    expect(() => log.append({ ...base, action: '' })).toThrow(RangeError);
    expect(() => log.append({ ...base, entityType: '' })).toThrow(RangeError);
    expect(() =>
      log.append({ ...base, actorType: 'root' as unknown as 'user' }),
    ).toThrow(RangeError);
  });

  it('filtra por comunidad y conserva before/after', () => {
    const log = new InMemoryAuditLog();
    log.append(base);
    log.append({ ...base, communityId: 'c2', action: 'payment.succeeded' });
    log.append({ ...base, actorType: 'agent', actorId: 'noa', action: 'agent.action_executed' });

    const c1 = log.forCommunity('c1');
    expect(c1).toHaveLength(2);
    expect(c1[0]?.before).toEqual({ status: 'pending_approval' });
    expect(c1[1]?.actorType).toBe('agent');
    expect(log.forCommunity('c2')).toHaveLength(1);
    expect(log.count()).toBe(3);
  });

  it('mapea al row de public.audit_log', () => {
    const log = new InMemoryAuditLog();
    const event = log.append({ ...base, requestId: 'req-9' });
    expect(toAuditRow(event)).toMatchObject({
      community_id: 'c1',
      actor_type: 'user',
      actor_id: 'ana',
      action: 'expense.approved',
      entity_type: 'expense',
      entity_id: 'G-204',
      request_id: 'req-9',
      before: { status: 'pending_approval' },
      after: { status: 'approved' },
    });
  });
});
