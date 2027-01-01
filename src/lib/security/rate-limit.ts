/**
 * Rate-limit de borde (T065): ventana fija por IP + bucket de ruta.
 * Módulo puro con reloj inyectable; el estado vive en `globalThis` para
 * sobrevivir recargas de módulo (dev/HMR y lambda caliente).
 */

export interface RateLimitRule {
  bucket: string;
  limit: number;
  windowMs: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAtMs: number;
  retryAfterSeconds: number;
}

/**
 * Límites por minuto e IP. `/api/webhooks/*` (firma del PSP) y `/api/cron/*`
 * (Bearer CRON_SECRET) quedan fuera: los protege su propio mecanismo.
 */
export const RATE_LIMITS = {
  chat: { bucket: 'chat', limit: 40, windowMs: 60_000 },
  invitations: { bucket: 'invitations', limit: 60, windowMs: 60_000 },
  payments: { bucket: 'payments', limit: 120, windowMs: 60_000 },
  receipts: { bucket: 'receipts', limit: 120, windowMs: 60_000 },
  api: { bucket: 'api', limit: 1_200, windowMs: 60_000 },
} as const satisfies Record<string, RateLimitRule>;

export function classifyRoute(pathname: string): RateLimitRule | null {
  if (!pathname.startsWith('/api/')) return null;
  if (pathname.startsWith('/api/webhooks') || pathname.startsWith('/api/cron')) return null;
  if (pathname === '/api/chat' || pathname.startsWith('/api/chat/')) return RATE_LIMITS.chat;
  if (pathname.startsWith('/api/invitations')) return RATE_LIMITS.invitations;
  if (pathname.startsWith('/api/payments')) return RATE_LIMITS.payments;
  if (pathname.startsWith('/api/receipts')) return RATE_LIMITS.receipts;
  return RATE_LIMITS.api;
}

interface WindowEntry {
  windowStart: number;
  count: number;
}

export class FixedWindowRateLimiter {
  #entries = new Map<string, WindowEntry>();
  #now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.#now = now;
  }

  check(key: string, limit: number, windowMs: number): RateLimitDecision {
    const nowMs = this.#now();
    const existing = this.#entries.get(key);
    const entry: WindowEntry =
      existing && nowMs - existing.windowStart < windowMs
        ? existing
        : { windowStart: nowMs, count: 0 };
    entry.count += 1;
    this.#entries.set(key, entry);
    if (this.#entries.size > 5_000) this.#prune(nowMs, windowMs);

    const resetAtMs = entry.windowStart + windowMs;
    return {
      allowed: entry.count <= limit,
      limit,
      remaining: Math.max(0, limit - entry.count),
      resetAtMs,
      retryAfterSeconds: Math.max(1, Math.ceil((resetAtMs - nowMs) / 1000)),
    };
  }

  reset(): void {
    this.#entries.clear();
  }

  get size(): number {
    return this.#entries.size;
  }

  #prune(nowMs: number, windowMs: number): void {
    for (const [key, entry] of this.#entries) {
      if (nowMs - entry.windowStart >= windowMs) this.#entries.delete(key);
    }
  }
}

interface RateLimitGlobal {
  __noovaRateLimiter?: FixedWindowRateLimiter;
}

export function getRateLimiter(): FixedWindowRateLimiter {
  const store = globalThis as unknown as RateLimitGlobal;
  store.__noovaRateLimiter ??= new FixedWindowRateLimiter();
  return store.__noovaRateLimiter;
}

/** IP del cliente a partir de cabeceras de proxy (primer salto de XFF). */
export function clientKeyFromHeaders(
  get: (name: string) => string | null,
  fallback = 'local',
): string {
  const forwarded = get('x-forwarded-for');
  const first = forwarded?.split(',')[0]?.trim();
  return first || get('x-real-ip')?.trim() || fallback;
}

export interface RateLimitOutcome extends RateLimitDecision {
  rule: RateLimitRule;
  key: string;
}

/**
 * Evalúa el límite para una ruta. Devuelve `null` si la ruta no está sujeta a
 * rate-limit (no es /api/*, o es webhook/cron).
 */
export function enforceRateLimit(input: {
  pathname: string;
  clientKey: string;
}): RateLimitOutcome | null {
  const rule = classifyRoute(input.pathname);
  if (!rule) return null;
  const decision = getRateLimiter().check(
    `${rule.bucket}:${input.clientKey}`,
    rule.limit,
    rule.windowMs,
  );
  return { ...decision, rule, key: input.clientKey };
}
