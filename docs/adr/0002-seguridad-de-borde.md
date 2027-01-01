# ADR-0002 — Seguridad de borde: CSP, cabeceras y rate-limit en el proxy

**Estado**: Aceptado · **Fecha**: 2026-12-31

## Contexto

La app expone APIs públicas (invitaciones, webhooks, pagos, chat) y páginas con datos financieros.
T065 pide revisar cabeceras, rate-limit, secretos y RLS antes del piloto. Next.js 16 permite aplicar
cabeceras con `headers()` en `next.config.ts` y ejecutar lógica de borde en `src/proxy.ts` (nuevo
`middleware`). No hay infraestructura de Redis ni gateway externo en la Fase 1.

## Decisión

1. **Cabeceras de seguridad** (`src/lib/security/headers.ts`, aplicadas por `next.config.ts` a `/*`):
   - `Content-Security-Policy`: `default-src 'self'`; scripts propios + inline (`'unsafe-inline'`,
     necesarios para la hidratación de Next; `'unsafe-eval'` solo en desarrollo); `connect-src` incluye
     `'self'`, `https:`, `wss:` y la URL pública de Supabase (`NEXT_PUBLIC_SUPABASE_URL`, con su `ws://`
     equivalente para local/dev); `frame-ancestors 'none'`; `base-uri 'self'`; `form-action 'self'`;
     `object-src 'none'`.
   - `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy:
     strict-origin-when-cross-origin`, `Permissions-Policy` (cámara/micrófono/geolocalización/usb
     deshabilitados; `payment=(self)`), `Strict-Transport-Security`, `Cross-Origin-Opener-Policy:
     same-origin`, `X-DNS-Prefetch-Control: off`.
2. **Rate-limit** (`src/lib/security/rate-limit.ts` aplicado en `src/proxy.ts` para `/api/*`):
   ventana fija por IP (primer salto de `X-Forwarded-For`) y bucket de ruta. Límites por minuto:
   `chat` 40, `invitations` 60, `payments` 120, `receipts` 120, resto de la API 1200.
   `/api/webhooks/*` y `/api/cron/*` quedan exentos (los protege la firma del PSP / `CRON_SECRET`).
   Respuesta 429 con el contrato de error (`{ error: { code: 'RATE_LIMITED', message } }`) y
   `Retry-After`.
3. **Gate estático de RLS** (`scripts/check-rls.mjs`, `npm run check:rls`, job `spec + docs check`):
   falla si una tabla no tiene `enable row level security`, si una tabla con RLS no tiene políticas
   (salvo allowlist `SERVICE_ONLY`) o si una tabla de dominio no tiene `community_id` (salvo tablas
   globales `organizations`, `communities`, `people`).

## Consecuencias

- El rate-limit en memoria es **por instancia**: suficiente para el piloto (una instancia) y para
  tests; en despliegue multi-instancia migrar el store a Redis/Upstash sin cambiar la interfaz
  (`FixedWindowRateLimiter`).
- La CSP sin `nonce` requiere `'unsafe-inline'` en scripts; el siguiente paso (roadmap) es generar
  nonces en el proxy y eliminar `'unsafe-inline'`.
- `connect-src` se calcula en build/arranque con `NEXT_PUBLIC_SUPABASE_URL`: en CI/e2e (Supabase local
  por HTTP) incluye `http://127.0.0.1:54321` y su `ws://`; en producción la URL es HTTPS.
- El gate de RLS es intencionalmente estático (no reemplaza los tests de aislamiento de integración):
  detecta tablas nuevas sin política en el PR antes de tocar la base.

## Alternativas consideradas

- **CSP con nonce por request en middleware**: más estricta, pero incompatibiliza páginas estáticas y
  añade complejidad en Next 16; se pospone con la migración a producción multi-instancia.
- **Rate-limit en cada route handler**: repite lógica; el proxy ya intercepta todo `/api/*`.
- **Solo confiar en Vercel/Cloudflare WAF**: no hay proveedor decidido y el piloto puede correr en
  VPS propio; el gate en código viaja con la app.

## Referencias

- `src/lib/security/headers.ts`, `src/lib/security/rate-limit.ts`, `src/proxy.ts`, `next.config.ts`
- `tests/unit/security.test.ts`
- `scripts/check-rls.mjs`
- OWASP Secure Headers Project; Next.js docs (`headers()`, `proxy`).
