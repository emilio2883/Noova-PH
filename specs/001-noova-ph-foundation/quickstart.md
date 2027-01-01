# Quickstart — Noova PH (Fase 1)

**Estado actual**: Fundaciones (T001–T017), US1 · Comunidad (T018–T024), US2 · Facturación (T025–T031), US3 · Pagos (T032–T040), US4 · Panel/junta/auditoría (T041–T045), US5/US6 · Agentes (T046–T057) y P2 · US7–US10 (T058–T063) implementadas; la app Next.js y la base Supabase local se levantan con los comandos de abajo (Supabase local requiere Docker). Para los crons define `CRON_SECRET` y llama `POST /api/cron/late-fees` (mora) o `POST /api/cron/ticket-surveys` (encuestas PQRS a las 24 h del cierre) con `Authorization: Bearer *** Los pagos usan el PSP simulado por defecto en desarrollo (`PAYMENTS_PROVIDER=mock`); en producción configura `PAYMENTS_PROVIDER=yappy|paguelofacil` y sus credenciales. La facturación electrónica usa el PAC simulado determinista por defecto (`PAC_PROVIDER=mock`); en producción configura `PAC_PROVIDER=http` con `PAC_API_URL` y `PAC_API_KEY`. **Pulido (T064–T067) cerrado**: accesibilidad WCAG 2.2 AA automatizada con axe-core (`tests/e2e/a11y.spec.ts`), CSP/cabeceras/rate-limit de borde (`src/lib/security/`, `next.config.ts`, `src/proxy.ts`), auditoría estática de RLS (`npm run check:rls`), runbook de onboarding (`docs/runbooks/onboarding-piloto.md`), checklist legal D8, guion de demo y convergencia (`specs/001-noova-ph-foundation/convergence.md`). Queda pendiente T068: ejecutar el piloto real y llenar `docs/piloto/registro-metricas.md`.

## Prerrequisitos

- Node.js 24 LTS + npm 11
- Docker Desktop (para Supabase local) o un proyecto Supabase de desarrollo
- `specify` CLI 1.4.2 (spec-kit) — ya instalado en este equipo
- Git y credenciales de GitHub con acceso al repo
- (Para integraciones reales, no para el primer arranque) cuenta de WhatsApp Business, sandbox del PSP y, en P2, contrato PAC

## Puesta en marcha (cuando exista la app)

```bash
# 1. Dependencias
npm install

# 2. Variables de entorno
cp .env.example .env.local
# completar: NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY,
# SUPABASE_SERVICE_ROLE_KEY, LITELLM_BASE_URL, LITELLM_API_KEY,
# WHATSAPP_*, PSP_* (Yappy/PagueloFácil/Tilopay), PAC_* (PAC_PROVIDER/PAC_API_URL/PAC_API_KEY),
# VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY/NEXT_PUBLIC_VAPID_PUBLIC_KEY (Web Push opcional), APP_URL

# 3. Base local + migraciones + seed
npx supabase start
npm run db:reset

# 4. App
npm run dev          # http://localhost:3000

# 5. Gates
npm run lint
npm run typecheck
npm test
npm run test:integration   # RLS, ledger, pagos
npm run test:e2e           # Playwright
npm run test:evals         # agentes (si LITELLM_* está configurado)
node scripts/check-docs.mjs
npm run check:rls          # auditoría estática de RLS (tablas/políticas/community_id)
```

## Cuentas del seed

| Persona | Email | Rol | PH |
|---|---|---|---|
| Ana Admin | `ana@demo.noova.ph` | `org_admin` | Costa del Saber |
| Luis Propietario | `luis@demo.noova.ph` | `owner` (unidad A-101) | Costa del Saber |
| Marta Inquilina | `marta@demo.noova.ph` | `tenant` (unidad A-101) | Costa del Saber |
| Junta | `junta@demo.noova.ph` | `board_member` | Costa del Saber |
| Otra PH | `otro@demo.noova.ph` | `org_admin` | Otra PH (para probar aislamiento) |

Las contraseñas del seed son solo para desarrollo local y no deben usarse en ningún ambiente compartido.

## Escenarios de validación (según `spec.md`)

1. **US1 — estructura**: iniciar sesión como Ana, crear una PH de 4 unidades (coeficientes 4000/3000/2000/1000), importar propietarios, invitar a Luis; verificar que Luis solo ve su unidad y que `otro@demo.noova.ph` recibe 404 en la PH de Ana.
2. **US2 — facturación**: emitir el período `2026-12`, ver 4 cargos con desglose (cuota, fondo ≥ 1 %), verificar que re-emitir no duplica; aplicar un pago parcial y comparar el saldo con `unit_balances` y el libro mayor.
3. **US3 — pago**: como Marta, abrir el enlace de pago, pagar con `MockProvider`; simular el webhook dos veces; verificar un solo pago, saldo actualizado, recibo descargable y asiento de auditoría.
4. **US4 — panel**: como Ana, ver recaudación, morosidad, unidades al día y caja; abrir el drill-down y confirmar que cada número suma los asientos; exportar CSV.
5. **US5 — asistente**: desde WhatsApp mock (o chat PWA), pedir «¿cuánto debo?»; verificar OTP de identidad, saldo exacto, enlace de pago; pedir datos de otra unidad y confirmar la negativa registrada.
6. **US6 — copiloto**: como Ana, enviar la foto de una factura; revisar el borrador extraído; aprobar; verificar gasto en el libro mayor, asiento en `audit_log` y consumo en `ai_usage`.
7. **US7–US10 (P2)**: crear un ticket y ver SLA; reservar un área y pagar; publicar comunicado y ver acuse de lectura; emitir factura electrónica en sandbox del PAC.

## Troubleshooting

- **`specify integration status` reporta `ERROR unsafe-multi-install`**: es una limitación del CLI al coexistir `hermes` (no declarado multi-install safe) con `claude` y `codex`; las tres integraciones funcionan. No impide los scripts.
- **Supabase local no arranca**: verificar Docker Desktop y puertos 54321–54324 libres.
- **Webhook del PSP no llega en local**: usar túnel (ngrok/cloudflared) y configurar `APP_URL` pública; para pruebas, `MockProvider` permite simular el evento localmente.
- **Costo de IA inesperado**: revisar `ai_usage` y la bolsa de créditos por PH; el orquestador corta al superar el límite configurado.
