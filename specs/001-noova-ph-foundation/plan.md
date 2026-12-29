# Implementation Plan: Noova PH — Núcleo operativo, hub de pagos y copiloto agéntico

**Branch**: `feat/001-noova-ph-foundation` | **Date**: 2026-12-28 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/001-noova-ph-foundation/spec.md` (decisiones D1–D8 aprobadas en la ronda de grill).

## Summary

Construir el núcleo de Noova PH para una administradora pequeña de Ciudad de Panamá: alta de comunidad y estructura, facturación de cuotas con libro mayor, hub de pagos con PSP local (Yappy/ACH/tarjetas), panel administrativo trazable, PWA del residente, asistente de residentes por WhatsApp/PWA y copiloto de administración con aprobaciones y auditoría. El enfoque técnico es un **monolito modular Next.js + Supabase** con RLS por `community_id`, un **libro mayor de doble entrada** como fuente de verdad del dinero y un **runtime de agentes propio** (herramientas tipadas, políticas, aprobaciones, RAG por comunidad, gateway LiteLLM → Huawei MaaS con fallback).

## Technical Context

**Language/Version**: TypeScript 5.x estricto sobre Node.js 24 LTS; React 19 / Next.js 16 (App Router). SQL PostgreSQL 15+ (Supabase).

**Primary Dependencies**: `next`, `react`, `@supabase/supabase-js`, `@supabase/ssr`, `zod`, `decimal.js`, `tailwindcss` (v4) + `shadcn/ui` (Radix), `lucide-react`, `date-fns-tz`, `pino` (logs), `@react-pdf/renderer` o Puppeteer para PDFs, `web-push`, `resend` (email), SDK/HTTP de WhatsApp Cloud API, adaptadores PSP (Yappy Comercial, PagueloFácil/Tilopay, ACH), `openai` (cliente compatible con LiteLLM). Desarrollo: `supabase` CLI, `vitest`, `@testing-library/react`, `playwright`, `eslint`, `prettier`, `tsx`. Evaluaciones de agentes: script propio con set dorado en `tests/evals`.

**Storage**: PostgreSQL (Supabase) con RLS, `pgvector` para reglamentos/documentos, Supabase Storage (comprobantes, facturas, fotos), Redis/Upstash opcional para rate-limit y colas (o `pg-boss` sobre Postgres para empezar).

**Testing**: Vitest (unitarias de dominio y contratos), integración contra Supabase local (RLS y libro mayor), Playwright (e2e de pagar, cargar gasto, reservar, PQRS), contract tests con fixtures de PSP/WhatsApp/PAC, evals de agentes con umbrales de SC-004/SC-008/SC-009.

**Target Platform**: Web (PWA instalable, móvil-first) en Vercel + Supabase Cloud (us-east-1); WhatsApp Cloud API; sin app nativa en Fase 1.

**Project Type**: Aplicación web full-stack (monolito modular) + servicios de fondo (webhooks, jobs).

**Performance Goals**: panel < 3 s con 500 unidades (SC-004/FR-036); webhook de pago aplicado < 30 s (SC-003); facturación de 500 unidades < 2 min (SC-002); PWA Lighthouse ≥ 90 móvil; p95 de respuestas de agente < 8 s (objetivo operativo).

**Constraints**: Multi-tenant con RLS; dinero en enteros (`amount_cents BIGINT`) y `decimal.js` solo para repartos; idempotencia en webhooks; auditoría append-only; sin dependencia de Stripe; WhatsApp con plantillas aprobadas; cumplimiento Ley 284/2022, Ley 81/2019, SFEP (P2); costo de IA medido por créditos.

**Scale/Scope**: 1 administradora design partner, 1 PH piloto (20–150 unidades) y 2 PH en onboarding; diseño para 50 PH / 10,000 unidades en 12 meses; ~15 pantallas de admin, ~10 de residente, 6 agentes.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Artículo | Gate | Estado |
|---|---|---|
| I. Aislamiento multi-tenant | Toda tabla de dominio con `community_id`; RLS activo; test de aislamiento entre 2 PH en CI | **PASS (diseño)** — se implementa en Fase 2 (Foundational) |
| II. Dinero exacto y trazable | Libro mayor de doble entrada, `amount_cents`, idempotencia, conciliación automatizada | **PASS** — `data-model.md` define asientos y reglas |
| III. Agentes con aprobación | Tool registry con Zod, policy engine, cola de aprobaciones, `audit_log`, medición de costo | **PASS** — runtime en `src/modules/agents` |
| IV. Cumplimiento Panamá | Reglas parametrizadas: recargo ≤ 20 %, fondo ≥ 1 %, quórum/actas (Fase 2), SFEP (P2) | **PASS** — validación legal D8 antes del piloto |
| V. Test-First | Tests antes de código en dinero, RLS, pagos y herramientas de agentes; evals de IA | **PASS** — tareas TDD en `tasks.md` |
| VI. Simplicidad | Monolito modular; marketplace/puntos/alquileres fuera de Fase 1; máximo 3 superficies por fase | **PASS** — alcance recortado D2 |
| VII. Resident-first | PWA + WhatsApp sin app; WCAG AA; i18n ES/EN | **PASS** |
| VIII. Observabilidad | Logs estructurados, métricas de negocio, `ai_usage`, audit log | **PASS** |
| IX. Seguridad | Secretos en Vercel/Supabase; MFA admin; RLS; validación Zod; revisión P0/P1 | **PASS** |
| X. Spec-driven | spec/plan/tasks + ADR-0001; PR + CI | **PASS** |

**Violaciones a justificar**: ninguna al inicio. Si se agregara un microservicio o un proveedor adicional sin ADR, se documenta en Complexity Tracking.

## Project Structure

### Documentation (this feature)

```text
specs/001-noova-ph-foundation/
├── plan.md              # Este archivo
├── spec.md              # Qué y por qué (aprobada)
├── research.md          # Benchmark y contexto Panamá
├── data-model.md        # Entidades, RLS, libro mayor, reglas
├── quickstart.md        # Cómo levantar y validar
├── contracts/           # Contratos de API, webhooks y herramientas de agentes
├── evidence/rea/        # Evidencia REA (Munily)
└── tasks.md             # Tareas TDD por historia
```

### Source Code (repository root)

```text
src/
├── app/
│   ├── (auth)/login, registro, aceptar-invitacion
│   ├── (admin)/[community]/dashboard, unidades, finanzas, pagos, gastos,
│   │   personas, pqrs, reservas, comunicados, configuracion, auditoria
│   ├── (resident)/[community]/inicio, estado-de-cuenta, pagar, reservas,
│   │   pqrs, comunicados, perfil
│   └── api/
│       ├── webhooks/psp/[provider]/route.ts
│       ├── webhooks/whatsapp/route.ts
│       ├── chat/route.ts
│       └── cron/billing, reconcile, reminders, reservations-reminders
├── modules/
│   ├── communities/     # PH, torres, unidades, miembros, invitaciones
│   ├── billing/         # cargos, períodos, presupuesto, fondo, mora
│   ├── ledger/          # asientos, saldos, conciliación, reportes
│   ├── payments/        # PaymentProvider, PSPs, allocaciones, recibos
│   ├── expenses/        # gastos, proveedores, presupuesto
│   ├── tickets/         # PQRS, SLA, encuesta
│   ├── reservations/    # áreas comunes, reglas, calendario
│   ├── announcements/   # comunicados, lectura, eventos
│   ├── agents/          # orquestador, tools, policies, RAG, approvals, usage
│   ├── notifications/   # WhatsApp, push, email, plantillas
│   ├── saas/            # planes, suscripción, créditos IA
│   └── audit/           # audit_log, consultas para junta
├── lib/                 # supabase clients, money, ids, rls, result, logger
├── components/          # UI compartida (shadcn/ui, tokens Noova)
└── styles/
supabase/
├── migrations/          # tablas, índices, RLS, funciones, vistas
└── seed.sql
tests/
├── unit/                # dominio (dinero, mora, fondo, asignación, puntos)
├── integration/         # RLS, ledger, facturación, pagos (Supabase local)
├── contracts/           # PSP, WhatsApp, PAC (fixtures)
├── e2e/                 # Playwright
└── evals/               # set dorado de preguntas y acciones de agentes
scripts/
└── check-docs.mjs
docs/
├── adr/0001-stack-y-pagos.md
└── design/noova-ph-estrategia-v1.html
```

**Structure Decision**: un solo proyecto Next.js en la raíz con módulos por dominio en `src/modules`, migraciones SQL en `supabase/` y tests por tipo en `tests/`. Separa el dominio (servicios puros) del transporte (route handlers/server actions) y comparte los mismos casos de uso con la UI, los webhooks y las herramientas de agentes. No se crean paquetes separados hasta que exista una razón (Art. VI).

## Fases de implementación

### Fase 0 — Decisiones y contratos (este PR)

- ADR-0001 (stack, PSP local, gateway IA, hosting) — aceptado.
- Contratos de API/webhooks/herramientas y modelo de datos.
- Benchmark HTML y guion de demo del piloto.

### Fase 1 — Fundaciones (bloqueante)

- Proyecto Next.js con TS estricto, lint, Vitest, Playwright, Supabase local.
- Migraciones base: organizaciones, PH, torres, unidades, personas, membresías, RLS helpers.
- `money` (centavos + decimal.js), `ledger` (asientos, saldos), `idempotency`, `audit_log`, `logger`.
- Shell de UI con tokens Noova y layouts admin/residente; auth con Supabase + MFA admin.
- CI: lint + typecheck + unit + integration (RLS) + e2e smoke + `check-docs`.

### Fase 2 — US1 (estructura) y US2 (facturación)

- Alta de PH, torres/unidades CSV, invitaciones, roles.
- Períodos, cargos, líneas, mora con tope 20 %, fondo 1 %, estado de cuenta PDF, presupuesto.

### Fase 3 — US3 (pagos) y US4 (panel)

- `PaymentProvider` + adaptador Yappy y PSP tarjetas/ACH (sandbox), webhooks idempotentes, aplicación de pagos, recibos, conciliación de extractos.
- Panel con KPIs derivados del libro mayor, drill-down, export, vista junta.

### Fase 4 — US5 y US6 (agentes)

- Runtime de agentes, tools de lectura/escritura, policy engine, aprobaciones, RAG por PH, WhatsApp Cloud API, PWA chat, medición de créditos IA, evals.
- Copiloto admin: gasto por foto, consulta de mora, borrador de comunicado, resumen mensual.

### Fase 5 — US7–US10 (P2)

- PQRS + SLA + encuesta; reservas con pago; comunicados/eventos; facturación electrónica PAC (cuando el piloto lo requiera).

### Fase 6 — Piloto y convergencia

- Onboarding de la PH piloto, migración de datos, validación legal, smoke tests, `speckit.converge`.
- Aprendizajes → ajustes de spec y backlog de Fase 2 (marketplace, puntos, alquileres, seguridad).

## Riesgos y mitigaciones

| Riesgo | Impacto | Mitigación |
|---|---|---|
| PSP local con API o sandbox limitado | Bloquea US3 | Iniciar contrato/sandbox en paralelo a Fundaciones; adaptador con interfaz y modo simulado para desarrollo |
| WhatsApp Cloud API: plantillas y número | Bloquea asistente | Usar número de prueba y plantillas utilitarias; el chat PWA funciona como canal alterno |
| Precisión de IA en saldos/acciones | Pérdida de confianza | Las tools leen el libro mayor; el LLM no calcula montos; respuestas con fuente; evals y umbrales SC-004 |
| Fuga entre PH | Riesgo legal/reputacional | RLS + tests de aislamiento obligatorios; revisión P0; sin SQL generado por LLM |
| Complejidad del libro mayor | Bug de dinero | Doble entrada, tests de conciliación, inmutabilidad, revisión humana P0 |
| Dependencia de Huawei MaaS (latencia/cuota) | Degradación del asistente | Gateway LiteLLM con fallback; timeout y mensaje de escalado |
| Alcance del piloto | Retraso | D2: núcleo primero; cambios de alcance requieren ADR y ajuste de spec |

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| (ninguna al inicio) | — | — |
