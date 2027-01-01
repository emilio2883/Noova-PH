# Noova PH

**El sistema operativo para comunidades residenciales.** Plataforma SaaS multi-tenant para administrar propiedad horizontal (PH) en Panamá y Latinoamérica: administración, hub de pagos, facturación, comunidad, seguridad, marketplace y agentes de IA que ejecutan trabajo real. Forma parte de **Noova Group**.

> **Estado**: **Fase 1 — Fundaciones (T001–T017), US1 · Comunidad (T018–T024), US2 · Facturación (T025–T031), US3 · Pagos (T032–T040), US4 · Panel (T041–T045), US5/US6 · Agentes (T046–T057) y P2 · US7–US10 (T058–T063) implementadas.** App Next.js 16 + TypeScript estricto, Supabase con migraciones `0001`–`0010` (tenancy, RLS, libro mayor, auditoría, comunidad, facturación/mora/presupuesto, pagos/webhooks/recibos/conciliación, KPIs, agentes/RAG/pgvector, operación P2), panel con drill-down y export CSV, vista de junta y auditoría, asistente de residentes (PWA + WhatsApp con OTP) y copiloto admin con 13 herramientas, aprobaciones humanas y medición de créditos de IA, PSP tras interfaz `PaymentProvider` (Mock, Yappy, PagueloFácil), recibos PDF, PQRS con SLA y encuesta de satisfacción, reservas de áreas comunes con tarifa/pago/cancelación, comunicados con acuse por torre y eventos con RSVP, facturación electrónica (PAC simulado/HTTP, XML/PDF, notas de crédito), auth con MFA, **P2 cerrado (P2-A/P2-B: Ley 81, planes SaaS, vehículos, horario de agentes, PWA instalable, Web Push VAPID, OFX/contracargos, adjuntos, QR, calendario de reservas, convocatorias)**, **pulido T064–T067** (accesibilidad WCAG 2.2 AA con axe-core en CI, CSP/cabeceras/rate-limit de borde, auditoría estática de RLS `npm run check:rls`, runbook de onboarding, checklist legal D8, guion de demo y convergencia FR/SC) y CI de 5 jobs. **Siguiente hito: piloto con la PH design partner (T068)** — plantilla de métricas en `docs/piloto/registro-metricas.md`.

## Qué resuelve

- **Administrar**: torres, unidades, propietarios, inquilinos, coeficientes, reglamentos, presupuestos, proveedores.
- **Cobrar**: cuotas ordinarias/extraordinarias, fondo para imprevistos, mora legal (≤ 20 %), pagos en línea, conciliación y estado de cuenta.
- **Atender**: asistente 24/7 por WhatsApp y PWA para residentes; copiloto para administradores que carga gastos, consulta mora y redacta comunicados con aprobación humana.
- **Transparentar**: panel para administrador y junta directiva, trazable al libro mayor; auditoría de cada acción de humanos y agentes.
- **Atender la operación**: PQRS con SLA y encuesta de satisfacción, reservas de áreas comunes con pago en línea y cancelación con devolución, comunicados con acuse de lectura por torre, eventos con RSVP y facturación electrónica (PAC/SFEP-DGI).
- **Crecer** (fases posteriores): seguridad/visitantes, alquileres, marketplace, comercio local y fidelización.

## Stack (ADR-0001 aceptado)

Next.js 16 + TypeScript · Supabase (Postgres, Auth, RLS, Storage, pgvector) · PWA · Tailwind CSS 4 · Flutter (móvil, fase 2) · LiteLLM + Huawei Cloud MaaS (DeepSeek-V3.2, GLM-5, Qwen3-VL) · WhatsApp Cloud API · PSP local (Yappy/ACH/tarjetas) · PAC para facturación electrónica DGI.

> Stripe **no** opera en Panamá (verificado 2026-12-28). Ver `specs/001-noova-ph-foundation/research.md` §6.

## Estructura del repositorio

```text
.specify/                       # tooling spec-kit (no editar a mano)
  memory/constitution.md        # constitución de Noova PH (fuente de verdad)
specs/001-noova-ph-foundation/
  spec.md                       # qué y por qué (historias, FR, criterios de éxito)
  plan.md · data-model.md · contracts/ · tasks.md · quickstart.md
  research.md                   # benchmark competitivo y contexto Panamá
  evidence/rea/                 # evidencia de inspección REA (Munily)
src/
  app/                          # App Router: (auth), (admin), (resident)
  modules/ledger/ · audit/      # dominio puro (doble entrada, bitácora)
  lib/                          # money, idempotency, logger, supabase, utils
  components/ui/                # primitivas de UI con tokens Noova
  proxy.ts                      # sesión Supabase + protección de rutas
supabase/
  config.toml
  migrations/0001_tenancy.sql … 0010_ops.sql (10 migraciones)
  seed.sql                      # PH Costa del Saber (2 torres, 12 unidades, cargos y pago)
tests/
  unit/                         # money, idempotency, ledger, audit (Vitest)
  integration/rls.test.ts       # RLS + libro mayor + auditoría contra Supabase local
  e2e/smoke.spec.ts             # Playwright
scripts/
  check-docs.mjs · seed-demo.ts · run-evals.ts
docs/                           # producto, workflow, ADR, diseño, inputs
.github/                        # CI (4 jobs), security audit, PR template, dependabot
AGENTS.md · CONTRIBUTING.md
```

## Cómo se trabaja

1. Leer `AGENTS.md`, `CONTRIBUTING.md` y `.specify/memory/constitution.md`.
2. Para cambios no triviales: `specs/NNN-<slug>/spec.md` → `plan.md` → `tasks.md`.
3. Rama corta (`feat/NNN-<slug>`, `fix/<slug>`, `chore/<slug>`, `docs/<slug>`) → PR → CI verde → squash merge. `main` protegido.
4. TDD obligatorio en reglas de negocio; `P0/P1` (dinero, datos, auth, RLS, agentes) requieren revisión humana.

## Comandos

```bash
npm install

# App
npm run dev            # http://localhost:3000
npm run build
npm run lint
npm run typecheck

# Tests
npm test               # unitarios + cobertura (dominio puro: money, ledger, billing, payments, agents, ops, fiscal)
npm run test:evals     # set dorado de agentes (determinista con MockLlmClient)
npm run test:e2e       # Playwright (levanta la app en :3100)

# Base de datos local (requiere Docker + Supabase CLI)
npm run db:start
npm run db:reset       # aplica migraciones 0001–0010 + seed
npm run db:seed        # o aplica supabase/seed.sql contra DATABASE_URL
npm run test:integration   # RLS + libro mayor + auditoría (RUN_INTEGRATION=1)

# Docs / spec-kit / seguridad
node scripts/check-docs.mjs
npm run check:rls      # auditoría estática de RLS (tablas, políticas, community_id)
specify check
```

> Sin Docker local, los tests de integración se ejecutan en el job `integration` de GitHub Actions (Supabase CLI + Docker del runner).

## Documentos clave

- [Constitución](.specify/memory/constitution.md)
- [Spec 001 — Núcleo operativo, hub de pagos y copiloto agéntico](specs/001-noova-ph-foundation/spec.md)
- [Plan técnico](specs/001-noova-ph-foundation/plan.md)
- [Modelo de datos](specs/001-noova-ph-foundation/data-model.md)
- [Contratos HTTP](specs/001-noova-ph-foundation/contracts/http-api.md) y [webhooks/agentes](specs/001-noova-ph-foundation/contracts/webhooks-and-agents.md)
- [Tasks](specs/001-noova-ph-foundation/tasks.md) · [Quickstart](specs/001-noova-ph-foundation/quickstart.md) · [Convergencia FR/SC](specs/001-noova-ph-foundation/convergence.md)
- [Runbook de onboarding del piloto](docs/runbooks/onboarding-piloto.md) · [Checklist legal D8](docs/legal/checklist-legal-d8.md) · [Guion de demo](docs/demo/guion-demo.md) · [Registro de métricas del piloto](docs/piloto/registro-metricas.md) · [Checklist P0 de seguridad](docs/security/p0-checklist.md)
- [Research — benchmark competitivo y contexto Panamá](specs/001-noova-ph-foundation/research.md)
- [ADR-0001 — Stack, pagos locales y gateway de IA](docs/adr/0001-stack-y-pagos.md) · [ADR-0002 — Seguridad de borde](docs/adr/0002-seguridad-de-borde.md)
- [Benchmark, agentes y blueprint visual (HTML)](docs/design/noova-ph-estrategia-v1.html)
- [Prototipo interactivo: panel admin, PWA y WhatsApp (HTML)](docs/design/noova-ph-prototype-v1.html)
- [Visión de producto (12 módulos)](docs/product-vision.md)
- [Flujo de trabajo](docs/WORKFLOW.md)
- [Contributing](CONTRIBUTING.md)

## Marca

Noova navy: fondo `#071C2C` · superficie `#0E2A40` · primario cyan `#35C7EE` · mint `#3DDC97` · coral `#FF6B6B` · warning `#F6C453`. Logo en `assets/brand/noova-logo.jpeg`.
