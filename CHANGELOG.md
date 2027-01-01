# Changelog

Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y SemVer.

## [No publicado]

### Añadido — P2-B · Cierre de brechas: PWA instalable, Web Push, OFX/contracargo, adjuntos, QR, calendario y convocatorias

- **Migración `0012_p2_operations.sql`**: tabla `push_subscriptions` (RLS del titular), `publish_announcement` actualizada para encolar notificación `push` por miembro además de pwa/whatsapp, `expense_drafts.cost_center`, tabla `payment_evidence` (RLS por unidad/staff), bucket privado `attachments` (10 MB; PDF/PNG/JPEG/WebP) con políticas de Storage por `community_id` (subida de miembros, lectura staff/junta o del cargador).
- **PWA instalable (FR-039)**: `public/manifest.webmanifest`, iconos 192/512 (`public/icons/`), `public/sw.js` (offline fallback + push + notificationclick), página `/offline`, componente `PwaRegister` (solo producción) y metadata `manifest`/`appleWebApp`/icons; `viewport.themeColor`.
- **Web Push (FR-040)**: `src/modules/notifications/web-push.ts` (`buildPushPayload`, `createWebPushSender` con VAPID o inyectable), `src/lib/ops/push.ts` (`dispatchPendingPush`; sin VAPID o sin suscripción queda `skipped`), API `POST/DELETE /api/push/subscriptions`, componente `PushToggle` en Comunicados; `createAnnouncement` y la aprobación del copiloto despachan el push.
- **Pagos**: `parseOfxBankStatement` + detección OFX en el importador de extractos (FR-030); `POST /api/payments/:id/chargeback` con reversión y auditoría `payment.chargeback` (FR-033); `POST /api/attachments` y evidencia adjunta en `/api/payments/manual` (FR-032); render SVG del QR del PSP en el checkout con `qrcode` (FR-025).
- **Reservas**: calendario mensual navegable (`?mes=YYYY-MM`, `modules/ops/calendar.ts`) en la página del residente (FR-044).
- **Asambleas**: `src/modules/assembly/convocation.ts` (validación de anticipación 10–20 días, fecha de convocatoria, hora de Panamá, segunda convocatoria +1 h, texto con Ley 284 y agenda), PDF con pdfkit y `POST /api/communities/:id/assemblies/convocation` auditado.
- **Tests**: `tests/unit/p2-operations.test.ts` (224 unitarios en total, 19 archivos), `tests/e2e/p2-b.spec.ts`, expectativas de US9 actualizadas para el canal `push`; `convergence.md` al día (54 ✅ · 5 parciales · 3 diferidos; P2 residual listado).

### Añadido — P2-A · Cierre de brechas: cumplimiento y configuración (Ley 81, planes SaaS, horario de agentes, vehículos, política de comisión)

- **Migración `0011_p2_compliance.sql`**: `data_subject_requests` (Ley 81) con RLS; RPCs `export_my_data`, `request_data_erasure`, `resolve_data_request`; columnas `communities.fee_payer_default` y `communities.plan` (`free/pro/volume`) + `trial_ends_at` por defecto a 30 días; RPC `community_subscription`; trigger `units_enforce_plan_limit` (límite de 15 unidades activas en Free tras la prueba); horario de agentes en `community_ai_settings` (`agent_hours_enabled/start/end`); tabla `vehicles` (placa única por PH, FK a unidad, RLS por unidad/staff).
- **Dominio**: `src/modules/saas/plans.ts` (catálogo Free/Pro/Volumen, `computeSubscription` con paridad RPC), `src/modules/agents/schedule.ts` (hora local por zona, ventana de atención, `AI_OFF_HOURS_REPLY`), `src/modules/communities/vehicles.ts` (normalización de placas y validación), `resolveFeePayer` en `fees.ts` (FR-062).
- **API**: `GET /api/me/data-export`, `POST /api/me/data-erasure`, `POST /api/data-requests/:id/resolve` (borra usuario de auth + anonimiza, solo admin/staff), `GET /api/communities/:id/subscription`, `GET/POST /api/communities/:id/vehicles`, `DELETE /api/vehicles/:id`, `PATCH /api/agent-settings`; `PATCH /api/communities/:id` acepta `fee_payer_default` y `plan`; el intento de pago aplica la política de comisión de la PH cuando no se especifica.
- **UI**: tarjeta «Suscripción SaaS» en el dashboard (plan, prueba, unidades/límite, tarifa); tarjeta de política de comisión del PSP en Finanzas; formulario de horario del asistente en Copiloto IA; página y menú «Vehículos»; tarjeta «Mis datos personales (Ley 81)» en Mi espacio (descarga JSON + solicitud de supresión) y vehículos de la unidad en el estado de cuenta.
- **Tests**: `tests/unit/p2-compliance.test.ts`, `tests/integration/p2-compliance.test.ts` (paridad RPC↔TS, límite de plan, horario sin consumo de IA, RLS de vehículos, export/supresión con anonimización), `tests/e2e/p2-a.spec.ts`; 210 unitarios en total.

### Añadido — Fase 1 · Pulido, seguridad y documentación (T064–T067)

- **Accesibilidad (T064 / SC-010)**: test e2e con `@axe-core/playwright` (`tests/e2e/a11y.spec.ts`) que exige 0 violaciones WCAG 2.2 AA (tags `wcag2a/2aa/21a/21aa/22aa`) en login, registro, onboarding, panel admin, aceptación de invitación, mi espacio, estado de cuenta, pago, checkout, PQRS residente y PQRS admin; token `--color-primary-foreground` (contraste de botones primarios), landmark `<main>` en auth, skip link «Saltar al contenido» en el panel, `tabIndex` en 15 contenedores con scroll horizontal, `viewport.themeColor`.
- **Seguridad de borde (T065)**: `src/lib/security/headers.ts` (CSP con `connect-src` a Supabase, `frame-ancestors 'none'`, sin `unsafe-eval` en producción; HSTS, `X-Frame-Options`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, COOP) aplicado vía `next.config.ts`; rate-limit de ventana fija por IP + bucket en `src/proxy.ts` (`/api/chat` 40/min, invitaciones 60, pagos 120, recibos 120, API 1200; webhooks y cron exentos) con respuesta 429 `RATE_LIMITED`; 10 tests unitarios nuevos (`tests/unit/security.test.ts`); ADR-0002.
- **Auditoría estática de RLS**: `scripts/check-rls.mjs` (`npm run check:rls`, step nuevo en el job `spec + docs check`): 47 tablas, RLS en 47/47, 46 con políticas + `psp_events` solo-service, todas las tablas de dominio con `community_id`.
- **Documentación (T066)**: `docs/runbooks/onboarding-piloto.md` (onboarding completo, variables, crons, verificación de salida, rollback), `docs/legal/checklist-legal-d8.md` (Ley 284/2022, Ley 81/2019, SFEP/DGI, brechas legales), `docs/demo/guion-demo.md` (demo de 12 minutos), `docs/piloto/registro-metricas.md` (plantilla SC-001…SC-012 y operativas), `docs/security/p0-checklist.md` (checklist P0/P1 con evidencia).
- **Convergencia (T067)**: `specs/001-noova-ph-foundation/convergence.md` con la matriz FR-001…FR-062 (52 implementados, 10 parciales, 3 diferidos por D2 + FR-060) y SC-001…SC-012, brechas priorizadas P1/P2/P3. `check-docs` exige los documentos nuevos.

### Añadido — Fase 1 · US5/US6 · Asistente de residentes y copiloto del administrador con aprobaciones (T046–T057)

- **Runtime de agentes** (`src/modules/agents/{llm,orchestrator,tools,policies,rag,expense-extract}.ts`): gateway LiteLLM OpenAI-compatible con `MockLlmClient` determinista para dev/tests/evals, bucle de tool-calls con límite de pasos y fallback de modelo, 13 herramientas con esquema Zod y policy engine (rol + verificación + riesgo), RAG con troceado por páginas y embeddings hash 64d.
- **Migración `0009_agents.sql`**: `conversations`, `messages`, `agent_actions`, `knowledge_documents`/`knowledge_chunks` (pgvector HNSW), `knowledge_gaps`, `ai_usage`, `community_ai_settings`, `handoffs`, `expense_drafts`, `tickets` (PQRS con folio y SLA), `amenities`, `reservations`, `announcements`; RLS por `community_id`; RPCs `approve_agent_action`, `reject_agent_action`, `complete_agent_action`, `post_expense_from_draft`, `publish_announcement`, `search_knowledge_chunks`, `agent_create_ticket`.
- **Servicios** (`src/lib/agents/{chat,whatsapp-flow,approvals,tool-executor,knowledge,usage,audit}.ts`): asistente de residentes y copiloto con persistencia, medición de uso/créditos, handoffs, aprobaciones humanas de un solo uso (15 min) que contabilizan el gasto en el libro mayor o publican el comunicado, y auditoría `agent.action_*`, `expense.posted`, `announcement.published`.
- **API**: `POST /api/chat`, `GET /api/agent-actions`, `POST /api/agent-actions/:id/approve|reject`, `GET/POST /api/communities/:id/knowledge`, `GET/POST /api/webhooks/whatsapp` (firma X-Hub-Signature-256, OTP de 6 dígitos, opt-out) y `POST /api/webhooks/whatsapp/simulate` (solo modo mock).
- **UI**: chat del residente en `/mi-espacio/[community]/asistente`; copiloto admin en `/admin/[community]/agentes` con cola de aprobaciones, handoffs abiertos, documentos RAG y panel de uso de IA; entrada «Copiloto IA» en la navegación.
- **Evals y tests**: set dorado `tests/evals/golden.json` + `npm run test:evals` en CI (SC-004/SC-008/SC-009); 42 tests unitarios nuevos (170 en total, 96,6 % líneas); integración US5/US6 (RLS, RAG aislado, aprobaciones, libro mayor, límites de IA, OTP WhatsApp); e2e US5/US6.

### Añadido — Fase 1 · US4 · Panel de salud financiera, junta y auditoría (T041–T045)

- **KPIs derivados del libro mayor** (`src/modules/ledger/reports.ts`): recaudación del mes, % de morosidad, unidades al día, gastos del mes, saldo de caja y Fondo para Imprevistos, con fecha de corte/período, drill-down por KPI (colección, gastos, caja, cartera vencida, unidades), morosidad por torre, ingresos vs. egresos, ejecución presupuestaria y export CSV.
- **Migración `0008_kpis.sql`**: vista `community_kpis` (security_invoker, hoy en `America/Panama`), RPC `community_kpis(community, month, as_of)` para cualquier corte (mismos números que `computeKpis`), lectura completa de `ledger_entries` para staff/junta e índices de apoyo.
- **API**: `GET /api/communities/:id/kpis` y `GET /api/communities/:id/kpis/:kpi/export` (CSV del drill-down, solo admin/staff/junta).
- **Pantallas**: dashboard admin con fecha de corte, tarjetas KPI enlazadas al drill-down, tablas de morosidad por torre, ingresos vs. egresos y ejecución presupuestaria; `…/junta` (solo lectura con últimas acciones) y `…/auditoria` (bitácora filtrable, solo lectura para staff y junta).
- **Tests**: 128 unitarios (97,2 % líneas), integración US4 (RPC = TS = libro mayor, identidades contables, RLS junta/ajenos, 500 unidades < 3 s) y e2e US4 (pago → panel → drill-down → CSV → corte en cero → junta → auditoría).

### Añadido — Fase 1 · US3 · Pagos en línea, webhook idempotente y conciliación (T032–T040)

- **Contrato de PSP** (`src/modules/payments/providers/`): interfaz `PaymentProvider` (`createIntent`, `parseWebhook`, `refund`), `MockProvider` (firma HMAC-SHA256 `x-mock-signature`, checkout interno `/pagar/[intentId]`), adaptador **Yappy Comercial** (`yappy.ts`) y adaptador de tarjetas/ACH **PagueloFácil** (`paguelofacil.ts`) con `fetchImpl` inyectable, registro por entorno (`resolveProvider`, mock bloqueado en producción) y tests de contrato con fixtures.
- **Dominio de pagos** (`src/modules/payments/`): `fees.ts` (comisión por proveedor/método, `fee_payer` resident o community, total y neto visibles en el checkout), `allocation.ts` (FIFO por vencimiento/alta, saldo a favor por exceso), `reconcile.ts` (parseo CSV de extractos con crédito/débito o monto firmado, propuestas matched/probable/ambiguous/unmatched).
- **Migración `0007_payments.sql`**: `payment_intents`, `payments` (folio `REC-YYYYMM-nnnnn`), `payment_allocations`, `psp_events`, `receipts`, `bank_statements`, `bank_transactions`; cuenta 5100 Comisiones de PSP; RPC `create_payment_intent`, `apply_payment` (idempotente por clave y por referencia del PSP, FIFO, asiento balanceado, recibo y auditoría), `mark_payment_intent`, `refund_payment` (reversión y recálculo de cargos), `import_bank_statement`, `confirm_reconciliation`; RLS por unidad y por rol.
- **API**: `/api/payments/intents` (+ `:id`, `:id/simulate`), `/api/payments` (lista filtrable), `/api/payments/manual` (efectivo/transferencia), `/api/payments/:id/refund`, `/api/webhooks/psp/[provider]` (firma → bitácora → apply_payment; duplicado `200 { duplicate: true }`), `/api/receipts/:id[.pdf]`, `/api/communities/:id/bank-statements`, `/api/communities/:id/reconciliations/:txId/confirm`.
- **Pantallas**: pagar en línea desde la PWA (`/mi-espacio/[community]/pagar/[unitId]`), checkout del intento con comisión visible, pago simulado y recibo (`/pagar/[intentId]`), conciliación bancaria en el admin (`/admin/[community]/conciliacion`) y enlaces de pago desde el estado de cuenta.
- **Tests**: 117 unitarios + contratos (cobertura global 97,1 % líneas), integración US3 contra Supabase local (idempotencia, monto distinto, FIFO parcial/exceso, reembolso y conciliación, RLS) y e2e US3 (pago mock → recibo PDF → saldo 0 → extracto → coincidencia confirmada).

### Añadido — Fase 1 · US2 · Cobrar la cuota mensual y el estado de cuenta (T025–T031)

- **Dominio de facturación** (`src/modules/billing/`): `billing.ts` (períodos YYYY-MM, reparto por coeficiente con mayor residuo, Fondo para Imprevistos con tasa efectiva ≥ 1 %, cargos manuales), `late-fees.ts` (corte en `America/Panama`, tope legal 2000 bps, cargo único o prorrateo), `budget.ts` (presupuesto anual con fondo mínimo) y `statement.ts` (saldo inicial, movimientos y saldo final derivados del libro mayor).
- **Migración `0006_billing.sql`**: `billing_periods`, `charges` (folio único `C-YYYYMM-nnnnn`), `charge_items`, `late_fee_runs`, `budgets`, `budget_lines`, `funds`; plan contable por defecto al crear la PH (1100/1010/4000/4010/4200/4300/5000); RPC `create_billing_period`, `issue_billing_period` (atómica, idempotente por período y proporcional al coeficiente), `create_manual_charges`, `run_late_fees` (idempotente por clave, sin capitalizar), `upsert_budget`; RLS por comunidad y por unidad.
- **API**: `/api/communities/:id/billing-periods[/:periodId[/issue]]`, `/api/communities/:id/charges`, `/api/communities/:id/late-fees/run`, `/api/communities/:id/budget`, `/api/units/:unitId/statement` y `statement.pdf` (pdfkit), `/api/cron/late-fees` (Bearer `CRON_SECRET`).
- **Pantallas**: `/admin/[community]/finanzas` (emitir facturación, recargos, cargo manual, presupuesto y fondo, períodos y cargos) y el espacio del residente (`/mi-espacio/[community]` con saldo por unidad y `/unidad/[unitId]` con estado de cuenta filtrable y descarga PDF).
- **Tests**: 82 unitarios (cobertura del dominio ≥ 85 %), integración US2 contra Supabase local (saldo ↔ libro mayor, idempotencia, mora, presupuesto, RLS por unidad) y e2e US2 (facturación → cargo → mora → propietaria → estado de cuenta → PDF → solo lectura).

### Añadido — Fase 1 · US1 · Configurar la comunidad y su estructura (T018–T024)

- **Dominio de comunidades** (`src/modules/communities/`): configuración de la PH con reglas de la Ley 284 (mora ≤ 20 %, Fondo para Imprevistos ≥ 1 %, vencimiento 1–28, USD/PAB), validación de unidades y coeficientes (10000 bps, tolerancia 0–500 bps), perfiles de rol y MFA.
- **Importador CSV** (`import.ts`): parser RFC 4180, encabezados con alias/acentos, porcentajes a bps sin float, errores por fila con línea, detección de duplicados y resumen con suma de coeficientes.
- **Invitaciones**: token aleatorio de 256 bits (solo se guarda SHA-256), expiración 7 días, vista previa pública enmascarada, aceptación con términos y vínculo automático persona ↔ membresía ↔ unidad.
- **Migración `0005_us1_community.sql`**: `create_community_for_current_user` ampliado, `get_invitation_by_token`, `accept_invitation` e `import_community_rows` (atómica, con validación de suma 100 %, duplicados y permisos).
- **API HTTP** (`/api/communities`, `/towers`, `/units`, `/units/import`, `/people`, `/invitations`, `/memberships/:id`, `/api/invitations/:token[/accept]`) con errores del contrato (`{ error: { code, message, details } }`) y `x-request-id`.
- **Pantallas**: onboarding de PH, gestión de estructura (torres/unidades + importación CSV con vista previa), personas e invitaciones, aceptación de invitación con registro, MFA con challenge AAL2 y enforcement en el proxy.
- **Tests**: 60 unitarios (cobertura global 97,8 % líneas), integración US1 contra Supabase local y e2e US1 con dos contextos de navegador (admin → CSV → invitación → propietaria en solo lectura).

### Añadido — Fase 1 · Fundaciones (T001–T017)

- **App Next.js 16** (App Router) con TypeScript estricto, Tailwind CSS 4 y tokens de la marca Noova.
- **Dominio de dinero** (`src/lib/money.ts`): centavos enteros, parseo sin float, reparto por coeficientes con método del mayor residuo y formateo USD/PAB.
- **Libro mayor de doble entrada** en memoria (`src/modules/ledger/ledger.ts`) como especificación ejecutable: asientos inmutables, idempotencia, saldos derivados y reversión por contrapartida.
- **Idempotencia** (`src/lib/idempotency.ts`): claves normalizadas, deduplicación, conflicto en curso y TTL.
- **Auditoría append-only** (`src/modules/audit/audit.ts`) con mapeo al `audit_log`.
- **Migraciones Supabase**:
  - `0001_tenancy.sql` — organizaciones, PH, torres, unidades, personas, membresías, relaciones y invitaciones; constraints legales (mora ≤ 20 %, fondo ≥ 1 %, día de vencimiento 1–28).
  - `0002_rls.sql` — funciones `auth_community_ids`, `auth_has_role`, `auth_unit_ids`, `auth_person_ids_in_my_communities` y políticas RLS por `community_id`.
  - `0003_ledger.sql` — cuentas, transacciones y asientos con trigger de balance diferido, inmutabilidad, RPC `post_ledger_transaction` idempotente y vista `unit_balances` con `security_invoker`.
  - `0004_audit.sql` — `audit_log` inmutable, RLS para staff/junta y RPC `write_audit`.
  - `seed.sql` — PH Costa del Saber: 2 torres, 12 unidades (10.000 bps), 3 personas, 2 cargos y 1 pago con saldos verificables.
- **Auth base**: login, registro, recuperación, MFA TOTP y callback con `@supabase/ssr`; protección de rutas vía `src/proxy.ts`.
- **Tests**: 28 unitarios (cobertura 97 % líneas en los módulos del dominio), integración RLS + ledger + auditoría (Supabase local) y e2e smoke con Playwright.
- **CI**: 4 jobs (`spec + docs check`, `quality`, `integration`, `e2e smoke`) + `Security Audit` (npm audit + gitleaks).
- **Tooling**: ESLint 10 flat config, Prettier, Vitest 5, Playwright 1.66, scripts `db:*`, `seed-demo.ts`, `run-evals.ts`.

### Corregido

- `dependabot.yml`: se retiró el ecosistema npm hasta que exista `package.json` (evitaba PRs fallidos en `main`).
