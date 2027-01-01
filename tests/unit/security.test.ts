import { afterEach, describe, expect, it } from 'vitest';
import {
  buildContentSecurityPolicy,
  buildSecurityHeaders,
} from '@/lib/security/headers';
import {
  FixedWindowRateLimiter,
  RATE_LIMITS,
  classifyRoute,
  clientKeyFromHeaders,
  enforceRateLimit,
  getRateLimiter,
} from '@/lib/security/rate-limit';

describe('seguridad — cabeceras de borde', () => {
  it('CSP de producción: sin eval, con frame-ancestors none y conexiones al backend', () => {
    const csp = buildContentSecurityPolicy({
      NODE_ENV: 'production',
      NEXT_PUBLIC_SUPABASE_URL: 'https://abcdef.supabase.co',
    });
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'unsafe-inline';");
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain('connect-src');
    expect(csp).toContain('https://abcdef.supabase.co');
    expect(csp).toContain('wss://abcdef.supabase.co');
    expect(csp).not.toContain('ws:');
  });

  it('CSP de desarrollo: permite eval y ws para HMR; incluye Supabase local http/ws', () => {
    const csp = buildContentSecurityPolicy({
      NODE_ENV: 'development',
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
    });
    expect(csp).toContain("script-src 'self' 'unsafe-inline' 'unsafe-eval'");
    expect(csp).toContain('http://127.0.0.1:54321');
    expect(csp).toContain('ws://127.0.0.1:54321');
    expect(csp).toMatch(/connect-src [^;]*ws:/);
  });

  it('CSP sin URL de Supabase configurada no falla', () => {
    const csp = buildContentSecurityPolicy({ NODE_ENV: 'production' });
    expect(csp).toContain("connect-src 'self' https: wss:");
    expect(csp).not.toContain('http://127.0.0.1');
  });

  it('cabeceras completas esperadas', () => {
    const headers = buildSecurityHeaders({ NODE_ENV: 'production' });
    const map = Object.fromEntries(headers.map((header) => [header.key, header.value]));
    expect(Object.keys(map).sort()).toEqual([
      'Content-Security-Policy',
      'Cross-Origin-Opener-Policy',
      'Permissions-Policy',
      'Referrer-Policy',
      'Strict-Transport-Security',
      'X-Content-Type-Options',
      'X-DNS-Prefetch-Control',
      'X-Frame-Options',
    ]);
    expect(map['X-Content-Type-Options']).toBe('nosniff');
    expect(map['X-Frame-Options']).toBe('DENY');
    expect(map['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(map['Permissions-Policy']).toContain('camera=()');
    expect(map['Permissions-Policy']).toContain('microphone=()');
    expect(map['Strict-Transport-Security']).toContain('max-age=63072000');
    expect(map['Cross-Origin-Opener-Policy']).toBe('same-origin');
    expect(map['X-DNS-Prefetch-Control']).toBe('off');
  });
});

describe('seguridad — rate limit', () => {
  afterEach(() => {
    getRateLimiter().reset();
  });

  it('clasifica rutas de la API y excluye webhooks/cron y páginas', () => {
    expect(classifyRoute('/login')).toBeNull();
    expect(classifyRoute('/admin/x/dashboard')).toBeNull();
    expect(classifyRoute('/api/webhooks/whatsapp')).toBeNull();
    expect(classifyRoute('/api/webhooks/psp/mock')).toBeNull();
    expect(classifyRoute('/api/cron/late-fees')).toBeNull();
    expect(classifyRoute('/api/cron/ticket-surveys')).toBeNull();
    expect(classifyRoute('/api/chat')).toBe(RATE_LIMITS.chat);
    expect(classifyRoute('/api/chat/stream')).toBe(RATE_LIMITS.chat);
    expect(classifyRoute('/api/invitations/abc')).toBe(RATE_LIMITS.invitations);
    expect(classifyRoute('/api/invitations/abc/accept')).toBe(RATE_LIMITS.invitations);
    expect(classifyRoute('/api/payments/intents')).toBe(RATE_LIMITS.payments);
    expect(classifyRoute('/api/payments/manual')).toBe(RATE_LIMITS.payments);
    expect(classifyRoute('/api/receipts/123.pdf')).toBe(RATE_LIMITS.receipts);
    expect(classifyRoute('/api/communities/x/kpis')).toBe(RATE_LIMITS.api);
  });

  it('ventana fija: permite hasta el límite, bloquea el excedente y reinicia al expirar', () => {
    let nowMs = 1_000_000;
    const limiter = new FixedWindowRateLimiter(() => nowMs);
    const first = limiter.check('k', 3, 60_000);
    expect(first).toMatchObject({ allowed: true, limit: 3, remaining: 2, resetAtMs: 1_060_000 });
    expect(first.retryAfterSeconds).toBe(60);
    expect(limiter.check('k', 3, 60_000)).toMatchObject({ allowed: true, remaining: 1 });
    expect(limiter.check('k', 3, 60_000)).toMatchObject({ allowed: true, remaining: 0 });
    const blocked = limiter.check('k', 3, 60_000);
    expect(blocked).toMatchObject({ allowed: false, limit: 3, remaining: 0 });
    expect(blocked.retryAfterSeconds).toBe(60);

    // Otra clave no se ve afectada.
    expect(limiter.check('otra', 3, 60_000)).toMatchObject({ allowed: true, remaining: 2 });

    // Al cerrar la ventana se reinicia el contador.
    nowMs += 60_000;
    const fresh = limiter.check('k', 3, 60_000);
    expect(fresh).toMatchObject({ allowed: true, remaining: 2, resetAtMs: nowMs + 60_000 });
  });

  it('retryAfterSeconds se redondea hacia arriba y nunca es 0', () => {
    let nowMs = 0;
    const limiter = new FixedWindowRateLimiter(() => nowMs);
    limiter.check('k', 1, 10_000);
    nowMs = 9_500;
    const blocked = limiter.check('k', 1, 10_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(1);
    expect(limiter.size).toBe(1);
    limiter.reset();
    expect(limiter.size).toBe(0);
  });

  it('podado de entradas viejas cuando el mapa crece', () => {
    let nowMs = 0;
    const limiter = new FixedWindowRateLimiter(() => nowMs);
    limiter.check('vieja', 5, 1_000);
    nowMs = 2_000_000;
    for (let index = 0; index < 5_001; index += 1) {
      limiter.check(`k${index}`, 5, 60_000);
    }
    // El podado elimina 'vieja' (fuera de ventana) al superar las 5 000 entradas.
    expect(limiter.size).toBeLessThanOrEqual(5_001);
    expect(limiter.check('vieja', 5, 1_000)).toMatchObject({ allowed: true, remaining: 4 });
  });

  it('clave de cliente desde cabeceras (XFF primer salto, X-Real-IP, fallback)', () => {
    const make =
      (values: Record<string, string | null>) =>
      (name: string): string | null =>
        values[name.toLowerCase()] ?? null;
    expect(clientKeyFromHeaders(make({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1' }))).toBe('203.0.113.9');
    expect(clientKeyFromHeaders(make({ 'x-forwarded-for': '  ', 'x-real-ip': '198.51.100.7' }))).toBe(
      '198.51.100.7',
    );
    expect(clientKeyFromHeaders(make({}))).toBe('local');
    expect(clientKeyFromHeaders(make({}), '127.0.0.1')).toBe('127.0.0.1');
  });

  it('enforceRateLimit ignora rutas exentas y aplica el bucket con el store global', () => {
    expect(enforceRateLimit({ pathname: '/admin', clientKey: 'ip' })).toBeNull();
    expect(enforceRateLimit({ pathname: '/api/webhooks/psp/mock', clientKey: 'ip' })).toBeNull();
    expect(enforceRateLimit({ pathname: '/api/cron/late-fees', clientKey: 'ip' })).toBeNull();

    const limiter = getRateLimiter();
    limiter.reset();
    // Agota el bucket de chat para una IP.
    let last: ReturnType<typeof enforceRateLimit> = null;
    for (let index = 0; index <= RATE_LIMITS.chat.limit; index += 1) {
      last = enforceRateLimit({ pathname: '/api/chat', clientKey: 'ip-chat' });
    }
    expect(last?.allowed).toBe(false);
    expect(last?.rule.bucket).toBe('chat');
    // Otra IP del mismo bucket sigue permitida.
    const other = enforceRateLimit({ pathname: '/api/chat', clientKey: 'ip-otra' });
    expect(other?.allowed).toBe(true);
    expect(other?.rule.bucket).toBe('chat');
    // La misma IP en otro bucket no está bloqueada.
    const general = enforceRateLimit({ pathname: '/api/communities', clientKey: 'ip-chat' });
    expect(general?.allowed).toBe(true);
    expect(general?.rule.bucket).toBe('api');
  });
});
