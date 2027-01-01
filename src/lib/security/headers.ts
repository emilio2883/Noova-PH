/**
 * Cabeceras de seguridad de borde (T065). Módulo puro (sin imports de Next)
 * para poder testearlo y para reutilizarlo desde `next.config.ts`.
 */

export interface SecurityHeaderEnv {
  NODE_ENV?: string;
  NEXT_PUBLIC_SUPABASE_URL?: string;
}

export interface SecurityHeader {
  key: string;
  value: string;
}

/**
 * CSP de la app: scripts propios (Next usa scripts inline para hidratación),
 * estilos inline (Tailwind + estilos de React), conexiones al backend Supabase
 * (URL pública configurada) y bloqueo total de iframes de terceros.
 */
export function buildContentSecurityPolicy(env: SecurityHeaderEnv = {}): string {
  const dev = env.NODE_ENV !== 'production';
  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const connect = ["'self'", 'https:', 'wss:'];
  if (supabaseUrl) {
    connect.push(supabaseUrl);
    if (supabaseUrl.startsWith('http://') || supabaseUrl.startsWith('https://')) {
      connect.push(supabaseUrl.replace(/^http/i, 'ws'));
    } else {
      connect.push(supabaseUrl);
    }
  }
  if (dev) connect.push('ws:');

  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src ${[...new Set(connect)].join(' ')}`,
    "frame-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');
}

/** Cabeceras aplicadas a todas las rutas (`headers()` de next.config.ts). */
export function buildSecurityHeaders(env: SecurityHeaderEnv = {}): SecurityHeader[] {
  return [
    { key: 'Content-Security-Policy', value: buildContentSecurityPolicy(env) },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    {
      key: 'Permissions-Policy',
      value: 'camera=(), microphone=(), geolocation=(), payment=(self), usb=()',
    },
    { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
    { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
    { key: 'X-DNS-Prefetch-Control', value: 'off' },
  ];
}
