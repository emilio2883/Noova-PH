---
description: "Tasks for Noova PH Fase 1 (núcleo, pagos y copiloto agéntico)"
---

# Tasks: Noova PH — Núcleo operativo, hub de pagos y copiloto agéntico

**Input**: Design documents from `specs/001-noova-ph-foundation/`

**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/`

**Tests**: TDD es no negociable (constitución Art. V). Cada tarea de test se escribe y falla antes de la implementación. Los tests de dinero, RLS y agentes son gate P0.

**Organización**: tareas agrupadas por historia de usuario; P1 primero (US1–US6), luego P2 (US7–US10). Marketplace y puntos (US11–US12) están fuera de Fase 1 (decisión D2).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: paralelizable (archivos distintos, sin dependencia)
- **[Story]**: US1…US10
- Rutas relativas a la raíz del repo.

---

## Phase 1: Setup (infraestructura compartida)

- [x] T001 Inicializar proyecto Next.js (App Router) + TypeScript estricto en la raíz con `package.json`, `tsconfig.json` (`strict`, `noUncheckedIndexedAccess`), `next.config.ts` y estructura `src/app`, `src/modules`, `src/lib`, `src/components`
- [x] T002 Configurar lint/format (ESLint flat + Prettier + `eslint-plugin-tailwindcss`), scripts `lint`, `typecheck`, `test`, `test:integration`, `test:e2e`, `test:evals`
- [x] T003 [P] Configurar Vitest (unit + integration) y Playwright (e2e) con `tests/setup` y umbral de cobertura para `src/modules/ledger`, `src/modules/billing`, `src/modules/payments`
- [x] T004 [P] Configurar Supabase local (`supabase/config.toml`), `.env.example` y script `npm run db:reset` (migraciones + seed)
- [x] T005 [P] Definir tokens de diseño Noova (colores, tipografía, radios, sombras) en `src/styles/tokens.css`, Tailwind y shell base de UI (shadcn/ui) con layouts `(admin)` y `(resident)`
- [x] T006 Extender `.github/workflows/ci.yml` con lint + typecheck + unit + integration + e2e smoke + `check-docs`, y agregar `security-audit.yml` (npm audit, gitleaks, CodeQL si está disponible)

**Checkpoint**: `npm run lint && npm run typecheck && npm test` corre en local y CI.

---

## Phase 2: Foundational (bloquea todas las historias)

- [x] T007 Migración `supabase/migrations/0001_tenancy.sql`: `organizations`, `communities`, `towers`, `units`, `people`, `memberships`, `unit_relations`, `invitations` + constraints (coeficientes 0..10000, due_day 1..28, late_fee_bps ≤ 2000)
- [x] T008 Migración `0002_rls.sql`: funciones `auth_community_ids()`, `auth_has_role()`, `auth_unit_ids()` y policies SELECT/INSERT/UPDATE en todas las tablas de dominio (sin DELETE en financieras)
- [x] T009 [P] Tests de integración RLS en `tests/integration/rls.test.ts`: usuario de PH A no lee/inserta/actualiza datos de PH B; `owner`/`tenant` solo ven sus unidades; `board_member` solo lectura — ejecutado en el job `integration` de CI (local requiere Docker + Supabase CLI)
- [x] T010 [P] `src/lib/money.ts` + `tests/unit/money.test.ts`: centavos enteros, `bps`, reparto por coeficiente con ajuste de redondeo, formato `USD`/`PAB`, rechazo de floats
- [x] T011 Migración `0003_ledger.sql`: `ledger_accounts`, `ledger_transactions`, `ledger_entries`, trigger de balance por transacción, RPC `post_ledger_transaction` (idempotente por `community_id, idempotency_key`), vista `unit_balances`
- [x] T012 [P] `src/modules/ledger/ledger.ts` + tests: débitos = créditos, saldo derivado, inmutabilidad (sin UPDATE/DELETE), reconstrucción de saldo desde cero
- [x] T013 [P] Migración `0004_audit.sql` + `src/modules/audit/audit.ts` + tests: `audit_log` append-only, función `write_audit`, consultas por PH y por entidad
- [x] T014 [P] `src/lib/idempotency.ts` + tests: clave compuesta, respuesta repetida, conflicto 409
- [x] T015 Autenticación Supabase (`@supabase/ssr`): login, registro, recuperación, MFA TOTP (inscripción + challenge AAL2) para `admin`/`staff`/`board_member`, aceptación de invitaciones en `src/app/(auth)` y proxy de sesión/rol con enforcement de MFA
- [x] T016 [P] Observabilidad: `src/lib/logger.ts` (pino con `community_id`, `request_id`, `actor_id`), helper de request-id y `x-request-id` en todas las rutas de US1 (`src/lib/api/http.ts`)
- [x] T017 [P] `supabase/seed.sql` + script `scripts/seed-demo.ts`: PH «Costa del Saber» (2 torres, 12 unidades, coeficientes que suman 10000, 3 personas con roles, 2 cargos y 1 pago de ejemplo) — usado por tests y demo

**Checkpoint**: base multi-tenant, auth, dinero, libro mayor, auditoría e idempotencia probados. Ninguna historia puede empezar antes.

---

## Phase 3: US1 — Configurar la comunidad y su estructura (P1)

**Goal**: una administradora crea su PH, carga torres/unidades/coeficientes, importa propietarios e invita residentes.
**Independent Test**: crear PH de 4 unidades, importar CSV, invitar 2 usuarios y verificar accesos y aislamiento.

- [x] T018 [P] [US1] Tests unitarios de validación de CSV y suma de coeficientes (`tests/unit/community-import.test.ts`) — escribir primero y ver fallar — `tests/unit/community-import.test.ts`, `community-domain.test.ts`, `community-members.test.ts`
- [x] T019 [US1] Servicio `src/modules/communities/communities.ts`: crear/editar PH, torres, unidades, validación de coeficientes (10000 bps) y configuración (`due_day`, `late_fee_bps`, `reserve_rate_bps`, moneda)
- [x] T020 [P] [US1] Servicio `src/modules/communities/members.ts`: personas, membresías, relaciones unidad-persona (propietario/inquilino con `share_bps`), invitaciones con token hasheado y expiración — tokens de 256 bits, hash SHA-256, expiración 7 días y RPC `accept_invitation`/`get_invitation_by_token` (0005)
- [x] T021 [US1] Importador CSV `src/modules/communities/import.ts` + route handler `src/app/api/communities/[id]/units/import/route.ts` (preview, errores por fila, confirmación) — RPC atómica `import_community_rows` con validación de suma 100 % y duplicados
- [x] T022 [US1] Pantallas admin: onboarding de PH, torres/unidades, importación CSV, personas e invitaciones en `src/app/(admin)/[community]/` — `/admin/onboarding`, `/admin/[community]/estructura`, `/admin/[community]/personas`
- [x] T023 [P] [US1] Pantalla de aceptación de invitación y registro en `src/app/(auth)/aceptar-invitacion/[token]/page.tsx`
- [x] T024 [US1] e2e `tests/e2e/us1-community.spec.ts`: onboarding, CSV, invitación, verificación de roles y bloqueo entre PH — cubre también la integración US1 en `tests/integration/us1-community.test.ts`

**Checkpoint**: US1 demostrable de forma independiente.

---

## Phase 4: US2 — Emitir cuotas, fondo y estado de cuenta (P1)

**Goal**: facturación mensual idempotente, mora con tope 20 %, fondo ≥ 1 %, estado de cuenta PDF.
**Independent Test**: facturar 4 unidades con coeficientes distintos, aplicar pago parcial y verificar saldo contra libro mayor.

- [x] T025 [P] [US2] Tests unitarios `tests/unit/billing.test.ts` y `billing-statement.test.ts`: reparto por coeficiente, ajuste de centavos, idempotencia por período, mora con tope 2000 bps, fondo mínimo 100 bps
- [x] T026 [US2] Migración `0006_billing.sql` (`billing_periods`, `charges`, `charge_items`, `late_fee_runs`, `budgets`, `budget_lines`, `funds`), plan contable por defecto y RLS
- [x] T027 [US2] Motor `src/modules/billing/billing.ts` + RPC `issue_billing_period`: emitir facturación (cargos + líneas + asientos en una transacción), re-emisión idempotente
- [x] T028 [P] [US2] `src/modules/billing/late-fees.ts`: cálculo con fecha de corte `America/Panama`, tope legal, asiento de recargo, RPC `run_late_fees` y job `src/app/api/cron/late-fees/route.ts`
- [x] T029 [P] [US2] `src/modules/billing/statement.ts`: estado de cuenta por unidad (saldo inicial, movimientos, saldo final) + PDF en `src/app/api/units/[unitId]/statement.pdf/route.ts` (`pdfkit`)
- [x] T030 [US2] Pantallas admin (`/admin/[community]/finanzas`): período/facturación, cargos, mora, presupuesto y fondo; pantalla residente (`/mi-espacio/[community]` y `/unidad/[unitId]`) de estado de cuenta
- [x] T031 [US2] e2e `tests/e2e/us2-billing.spec.ts` y test de integración `tests/integration/us2-billing.test.ts` (conciliación saldo ↔ libro mayor y RLS por unidad)

**Checkpoint**: US2 demostrable; los saldos cuadran con el libro mayor.

---

## Phase 5: US3 — Pagos en línea y conciliación (P1)

**Goal**: pagar con Yappy/ACH/tarjeta vía PSP local, webhook idempotente, aplicación FIFO, recibo, conciliación.
**Independent Test**: pagar un enlace en sandbox, recibir el webhook dos veces y verificar un solo pago y saldo actualizado.

- [x] T032 [P] [US3] Interfaz `PaymentProvider` + `MockProvider` + tests de contrato (`tests/contracts/payment-provider.test.ts`)
- [x] T033 [US3] Adaptador Yappy Comercial `src/modules/payments/providers/yappy.ts` con fixtures y contract tests (crear intento, parsear webhook, firma, refund)
- [x] T034 [P] [US3] Adaptador PSP tarjetas/ACH (`paguelofacil.ts` detrás de la misma interfaz) con fixtures y contract tests
- [x] T035 [US3] Migración `0007_payments.sql` (`payment_intents`, `payments`, `payment_allocations`, `psp_events`, `receipts`, `bank_statements`, `bank_transactions`) + RLS; RPC `apply_payment` (pago + asignaciones FIFO + asientos + recibo, idempotente)
- [x] T036 [US3] Pagos: `fees.ts` (comisión visible), `providers/registry.ts`, API `/api/payments/...` (intentos, simular mock, manual, reembolso, lista), webhook `src/app/api/webhooks/psp/[provider]/route.ts` con bitácora `psp_events`, recibo PDF `/api/receipts/[id].pdf` y job de conciliación
- [x] T037 [P] [US3] Aplicación FIFO y saldo a favor (`src/modules/payments/allocation.ts`) + tests (pago parcial, exceso, cargo futuro)
- [x] T038 [P] [US3] Importación de extracto y conciliación asistida (`src/modules/payments/reconcile.ts`) + tests con CSV de ejemplo
- [x] T039 [US3] Pantallas: pagar (`/mi-espacio/[community]/pagar/[unitId]`), detalle de pago/checkout (`/pagar/[intentId]`), conciliación (`/admin/[community]/conciliacion`), recibo (PDF)
- [x] T040 [US3] Tests de integración `tests/integration/us3-payments.test.ts` (webhook duplicado, monto distinto, FIFO, reembolso, conciliación, RLS); e2e `tests/e2e/us3-pay.spec.ts` con MockProvider

**Checkpoint**: US3 demostrable en sandbox; ningún webhook duplicado crea doble pago.

---

## Phase 6: US4 — Panel confiable para administrador y junta (P1)

**Goal**: KPIs derivados del libro mayor con drill-down, export y vista de junta.
**Independent Test**: con datos del seed, cada KPI coincide con la suma de asientos y el detalle lista las transacciones.

- [x] T041 [P] [US4] Vista SQL `community_kpis` + RPC `community_kpis(community, month, as_of)` (migración `0008_kpis.sql`, lectura completa del libro para staff/junta) + tests de integración de conciliación KPI ↔ asientos
- [x] T042 [US4] `src/modules/ledger/reports.ts`: recaudación, morosidad, unidades al día, gastos, caja, fondo, drill-down, morosidad por torre, ingresos vs egresos, ejecución presupuestaria y export CSV (incidencias/reservas quedan para la fase PQRS)
- [x] T043 [US4] Panel admin en `src/app/(admin)/admin/[community]/dashboard/` con fecha de corte/período, tarjetas KPI, drill-down y export CSV (`/api/communities/[id]/kpis[/:kpi/export]`)
- [x] T044 [P] [US4] Vista de junta directiva en modo lectura (`…/junta`) + pantalla de auditoría con filtro (`…/auditoria`)
- [x] T045 [US4] e2e `tests/e2e/us4-dashboard.spec.ts` y prueba de rendimiento con 500 unidades en `tests/integration/us4-kpis.test.ts` (< 3 s)

**Checkpoint**: dashboard confiable y exportable.

---

## Phase 7: US5 y US6 — Asistente de residentes y copiloto del administrador (P1)

**Goal**: WhatsApp/PWA 24/7 con identidad verificada y datos reales; copiloto que propone y ejecuta con aprobación.
**Independent Test**: preguntar saldo por WhatsApp (mock), recibir enlace; enviar foto de factura, confirmar borrador y ver el gasto en el libro mayor.

- [x] T046 [P] [US5] Tests unitarios del orquestador, policy engine, tools, RAG, extracción, WhatsApp y créditos (`tests/unit/agents-policy.test.ts`, 42 tests): scopes, aprobaciones, expiración, acción no permitida
- [x] T047 [US6] Migración `0009_agents.sql` (`conversations`, `messages`, `agent_actions`, `knowledge_documents/chunks` con pgvector HNSW, `knowledge_gaps`, `ai_usage`, `community_ai_settings`, `handoffs`, `expense_drafts`, `tickets`, `amenities`, `reservations`, `announcements`) + RLS + RPCs de aprobación/ejecución
- [x] T048 [US5] Runtime `src/modules/agents/{llm.ts,orchestrator.ts}` + `src/lib/agents/chat.ts`: gateway LiteLLM (OpenAI-compatible) con `MockLlmClient` determinista, bucle de tool-calls con límite de pasos, validación Zod, registro de costo/créditos y fallback de modelo
- [x] T049 [P] [US5] Tool registry (`src/modules/agents/tools.ts`) + ejecutor (`src/lib/agents/tool-executor.ts`) con las 5 tools de lectura y tests
- [x] T050 [US6] Tools de escritura y dinero + flujo de aprobación humana (`/api/agent-actions[/:id/approve|reject]`, `src/lib/agents/approvals.ts`): money/publish crean `agent_actions` pendientes (un solo uso, 15 min); aprobar contabiliza el gasto (D 5000/C 1010) o publica el comunicado
- [x] T051 [P] [US5] RAG (`src/modules/agents/rag.ts`, `src/lib/agents/knowledge.ts`, `POST /api/communities/:id/knowledge`): chunking por páginas, embeddings hash 64d, búsqueda pgvector filtrada por `community_id` (`search_knowledge_chunks`) y citas con documento/versión/página; tests de aislamiento
- [x] T052 [US5] WhatsApp (`/api/webhooks/whatsapp` + `/simulate` en modo mock, `src/lib/agents/whatsapp-flow.ts`): firma X-Hub-Signature-256, OTP de 6 dígitos (10 min, 5 intentos) antes de exponer datos, opt-out (BAJA/STOP) y handoff
- [x] T053 [US5] Chat PWA (`POST /api/chat` + `src/components/chat-panel.tsx` + `/mi-espacio/[community]/asistente`) con estados de carga, error, handoff y persistencia de conversación
- [x] T054 [US6] Copiloto admin (`/admin/[community]/agentes`): borrador de gasto (extracción determinista de texto/OCR + modelo de visión configurable vía LiteLLM), borrador de comunicado, resumen del mes, consulta de mora y UI de aprobaciones/handoffs/documentos
- [x] T055 [P] [US6] Medición de IA (`src/modules/saas/ai-credits.ts`, `src/lib/agents/usage.ts`): consumo por PH en `ai_usage`, crédito mensual con aviso al 80 %, pausa manual y degradación con mensaje; panel de uso en la página de agentes
- [x] T056 [US5/US6] Set dorado `tests/evals/golden.json` (20 residente, 10 admin, 5 inyecciones, 10 facturas) + `scripts/run-evals.ts` (`npm run test:evals`, también en CI) con umbrales SC-004/SC-008/SC-009
- [x] T057 [US5/US6] e2e `tests/e2e/us5-us6-agents.spec.ts` (chat PWA del residente, copiloto admin, aprobación de comunicado y gasto, dashboard y auditoría) + integración `tests/integration/us5-us6-agents.test.ts` (OTP WhatsApp, RLS, créditos, `audit_log` + `ai_usage`)

**Checkpoint**: asistente y copiloto funcionan sobre datos reales, con aprobaciones y auditoría.

---

## Phase 8: US7–US10 (P2, después del núcleo)

- [x] T058 [US7] Migración `0010_ops.sql` (PQRS con `tickets`/`ticket_events`/SLA/encuesta, `amenities`/`reservations` con reglas y cargo, `announcements`/`announcement_reads`, `events`/`event_rsvps`, `notifications`, `fiscal_settings`/`fiscal_invoices`) + RLS
- [x] T059 [P] [US7] PQRS: servicio, SLA por categoría, asignación, notificaciones, encuesta de satisfacción; UI admin/residente; tests
- [x] T060 [P] [US8] Reservas: reglas, exclusión de solapamiento, tarifa, intento de pago y confirmación por webhook; UI calendario; tests
- [x] T061 [P] [US9] Comunicados y eventos: publicación, acuse de lectura, confirmación de asistencia, push/WhatsApp; UI; tests
- [x] T062 [US10] Facturación electrónica: migración `fiscal_invoices`, adaptador PAC (feature flag), emisión/autorización/nota de crédito, PDF/XML, tests de contrato con fixture
- [x] T063 e2e de P2 (ticket, reserva con pago, comunicado con lectura)

---

## Phase 9: Polish, piloto y convergencia

- [x] T064 [P] Accesibilidad WCAG 2.2 AA y Lighthouse ≥ 90 en login, estado de cuenta, pago y PQRS; pruebas con teclado y lector — axe-core en `tests/e2e/a11y.spec.ts` (WCAG 2.2 AA), token `--color-primary-foreground` (contraste), landmarks y skip link, `tabIndex` en contenedores scrollables; Lighthouse se mide en staging con el procedimiento de `docs/piloto/registro-metricas.md`
- [x] T065 [P] Seguridad: revisión de RLS, rate-limit, headers, secretos, dependencias, gitleaks; checklist P0 — `src/lib/security/{headers,rate-limit}.ts` + `next.config.ts` + `src/proxy.ts` (CSP, cabeceras, 429), `scripts/check-rls.mjs` (`npm run check:rls` en CI), `docs/security/p0-checklist.md`, ADR-0002
- [x] T066 [P] Documentación: `README` de la app, runbook de onboarding del piloto, checklist legal D8 y guion de demo — `docs/runbooks/onboarding-piloto.md`, `docs/legal/checklist-legal-d8.md`, `docs/demo/guion-demo.md`, `docs/piloto/registro-metricas.md`
- [x] T067 Ejecutar `speckit.converge` contra `spec.md`, cerrar brechas y actualizar `CHANGELOG.md` — `specs/001-noova-ph-foundation/convergence.md` (FR-001…FR-062 y SC-001…SC-012), brechas priorizadas P1/P2/P3, `CHANGELOG.md` actualizado
- [ ] T068 Validar `quickstart.md` de punta a punta con la PH piloto y registrar métricas de SC-001…SC-012 — plantilla y procedimiento listos en `docs/piloto/registro-metricas.md`; ejecución pendiente con la PH piloto real (operación, no código)

---

## Dependencies & Execution Order

- **Setup (1)** → **Foundational (2)** → US1 → US2 → US3 → US4 → US5/US6 → P2 → Polish.
- US4 depende de US2/US3 (KPIs sobre datos reales). US5/US6 dependen de US1–US3 (identidad, saldos, pagos).
- US7–US10 dependen de Fundaciones y US1; pueden ejecutarse en paralelo entre sí una vez estabilizado el núcleo.
- Dentro de cada historia: tests primero (fallan) → modelos/migraciones → servicios → endpoints → UI → e2e.
- [P] = archivos independientes; no paralelizar dos tareas que tocan la misma migración o el mismo servicio.

## Implementation Strategy

1. **MVP mínimo demostrable**: US1 + US2 + US3 con MockProvider (pago simulado) → demo interna.
2. **Piloto**: integrar PSP sandbox real + US4 + US5/US6 (agentes) → PH piloto.
3. **P2**: PQRS, reservas, comunicados, facturación fiscal según obligación del piloto.
4. Cada historia se valida y despliega por separado; no se avanza con CI rojo ni con tests de RLS/dinero fallando.
