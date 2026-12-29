import { describe, expect, it, vi } from 'vitest';
import { IdempotencyConflictError, IdempotencyRegistry, idempotencyKey } from '@/lib/idempotency';

describe('idempotency', () => {
  it('normaliza las partes de la clave', () => {
    expect(idempotencyKey(' 2026-12 ', 'A-101', 42)).toBe('2026-12:a-101:42');
    expect(() => idempotencyKey('  ', '')).toThrow(RangeError);
  });

  it('hashea claves largas para no exceder el límite', () => {
    const key = idempotencyKey('pago', 'x'.repeat(400));
    expect(key).toHaveLength(64);
    expect(key).toMatch(/^[a-f0-9]+$/);
  });

  it('ejecuta una sola vez y reproduce el resultado', async () => {
    const registry = new IdempotencyRegistry();
    const operation = vi.fn(async () => ({ id: 'pay_1' }));
    const first = await registry.run('c1:pay:1', operation);
    const second = await registry.run('c1:pay:1', operation);
    expect(first).toEqual({ result: { id: 'pay_1' }, replayed: false });
    expect(second).toEqual({ result: { id: 'pay_1' }, replayed: true });
    expect(operation).toHaveBeenCalledTimes(1);
    expect(registry.has('c1:pay:1')).toBe(true);
  });

  it('claves distintas ejecutan operaciones distintas', async () => {
    const registry = new IdempotencyRegistry();
    await registry.run('k1', () => 1);
    const second = await registry.run('k2', () => 2);
    expect(second.result).toBe(2);
  });

  it('rechaza una segunda ejecución concurrente de la misma clave', async () => {
    const registry = new IdempotencyRegistry();
    let release: (value: string) => void = () => {};
    const pending = new Promise<string>((resolve) => {
      release = resolve;
    });
    const first = registry.run('k-concurrente', () => pending);
    await expect(registry.run('k-concurrente', () => 'otro')).rejects.toBeInstanceOf(
      IdempotencyConflictError,
    );
    release('ok');
    await expect(first).resolves.toEqual({ result: 'ok', replayed: false });
  });

  it('un fallo no queda cacheado y permite reintentar', async () => {
    const registry = new IdempotencyRegistry();
    await expect(
      registry.run('k-falla', () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(registry.has('k-falla')).toBe(false);
    const retry = await registry.run('k-falla', () => 'recuperado');
    expect(retry).toEqual({ result: 'recuperado', replayed: false });
  });

  it('purga resultados vencidos según el TTL', async () => {
    const registry = new IdempotencyRegistry(10);
    await registry.run('k-ttl', () => 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    registry.prune();
    expect(registry.has('k-ttl')).toBe(false);
  });
});
