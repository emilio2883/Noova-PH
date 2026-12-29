import { createHash } from 'node:crypto';

export class IdempotencyConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IdempotencyConflictError';
  }
}

/** Normaliza las partes de una clave de idempotencia a un identificador estable. */
export function idempotencyKey(...parts: Array<string | number>): string {
  const normalized = parts
    .map((part) => String(part).trim().toLowerCase())
    .filter((part) => part.length > 0)
    .join(':');
  if (normalized.length === 0) {
    throw new RangeError('La clave de idempotencia no puede estar vacía');
  }
  return normalized.length <= 200 ? normalized : createHash('sha256').update(normalized).digest('hex');
}

type Entry = { status: 'pending' } | { status: 'done'; result: unknown; completedAt: number };

/**
 * Registro de idempotencia en memoria (para tests y como referencia del
 * comportamiento que implementa la base de datos con `(community_id, idempotency_key)`).
 */
export class IdempotencyRegistry {
  readonly #entries = new Map<string, Entry>();
  readonly #ttlMs: number;

  constructor(ttlMs = 86_400_000) {
    this.#ttlMs = ttlMs;
  }

  async run<T>(
    key: string,
    operation: () => Promise<T> | T,
  ): Promise<{ result: T; replayed: boolean }> {
    const existing = this.#entries.get(key);
    if (existing) {
      if (existing.status === 'pending') {
        throw new IdempotencyConflictError(`Ya hay una operación en curso para la clave "${key}"`);
      }
      return { result: existing.result as T, replayed: true };
    }

    this.#entries.set(key, { status: 'pending' });
    try {
      const result = await operation();
      this.#entries.set(key, { status: 'done', result, completedAt: Date.now() });
      return { result, replayed: false };
    } catch (error) {
      this.#entries.delete(key); // un fallo no bloquea el reintento
      throw error;
    }
  }

  has(key: string): boolean {
    return this.#entries.has(key);
  }

  prune(now = Date.now()): void {
    for (const [key, entry] of this.#entries) {
      if (entry.status === 'done' && now - entry.completedAt > this.#ttlMs) {
        this.#entries.delete(key);
      }
    }
  }
}
