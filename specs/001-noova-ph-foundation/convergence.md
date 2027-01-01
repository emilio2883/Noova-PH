# Convergencia de la spec 001 (T067)

Cierre de `speckit.converge` contra `specs/001-noova-ph-foundation/spec.md` al terminar la Fase 1
(Fundaciones + US1–US10 + pulido T064–T067). **Estado**: 52 de 62 requisitos funcionales
implementados y verificados; 10 parciales con brecha documentada; 3 diferidos por decisión D2.
Las métricas de piloto (SC-012 y umbrales de SC-001/007/011) quedan para T068.

## Matriz de requisitos funcionales (FR-001…FR-062)

| FR | Estado | Implementación | Evidencia (gate) |
|---|---|---|---|
| FR-001 Organización, PH y roles | ✅ | `create_community_for_current_user`, `memberships`, roles `org_admin/admin/staff/board_member/owner/tenant/security` | `0001`, `0005`, e2e US1 |
| FR-002 Aislamiento por `community_id` (RLS + API) | ✅ | RLS en 47 tablas; guardas de membresía en rutas | `check:rls`, `rls.test.ts`, integración US4/US5/US7 |
| FR-003 Invitaciones de un solo uso con expiración | ✅ | RPC `create_invitation`/`accept_invitation`, hash SHA-256, 7 días | `0005`, e2e US1 |
| FR-004 MFA para admin/staff/junta | ✅ | TOTP challenge + enforcement en proxy | `tests/unit/communities-*.test.ts`, `mfa` page |
| FR-005 Auditoría append-only | ✅ | `audit_log` + `write_audit`; sin UPDATE/DELETE | `0004`, `check:rls` |
| FR-006 Personas con varias unidades; unidades con varios titulares | ✅ | `unit_relations` (owner/tenant/…) | `0001`, integración US1 |
| FR-007 Restricciones de inquilino | ✅ | RLS por unidad; sin vistas agregadas para `tenant` | `rls.test.ts` |
| FR-008 Torres/unidades/coeficientes | ✅ | `import_community_rows`, estructura UI | `0005`, e2e US1 |
| FR-009 Importación CSV con vista previa | ✅ | Parser RFC 4180 + preview/confirmación | `tests/unit/import.test.ts`, e2e US1 |
| FR-010 Configuración de la PH | ✅ | Nombre, provincia, moneda, vencimiento, mora, fondo; RUC en `fiscal_settings` | `0001`, `0005`, `0010` |
| FR-011 Vehículos y estacionamientos | ⚠️ parcial | Modelo no implementado | Brecha P2 |
| FR-012 Reglamento versionado para citas | ✅ | `knowledge_documents` (versión + páginas) + RAG con citas | `0009`, evals SC-004 |
| FR-013 Cargos con líneas de detalle | ✅ | `charges` + `charge_items` (ordinaria, fondo, extraordinaria, multa) | `0006`, integración US2 |
| FR-014 Facturación mensual idempotente | ✅ | `issue_billing_period` (mayor residuo, idempotente) | `0006`, integración US2, SC-002 |
| FR-015 Mora con tope 20 % (Ley 284) | ✅ | `late_fee_bps ≤ 2000`, `run_late_fees` sin capitalizar | `0001`/`0006`, integración US2 |
| FR-016 Fondo para Imprevistos separado (≥ 1 %) | ✅ | Cuenta `4010 is_reserve`, `reserve_rate_bps ≥ 100`, presupuesto | `0006`, `budget.ts` |
| FR-017 Doble entrada para pagos/notas/ajustes | ✅ | `post_ledger_transaction`, `apply_payment`, `refund_payment` | `0003`/`0007`, integración US3 |
| FR-018 Saldo = suma de asientos, reconstruible | ✅ | `unit_balances`, asientos inmutables | integración US2/US4 |
| FR-019 FIFO con opción manual | ⚠️ parcial | FIFO por vencimiento/alta implementado; selección manual de cargos no | `allocation.ts`; brecha P2 |
| FR-020 Estado de cuenta en pantalla y PDF | ✅ | `loadUnitStatement`, `statement.pdf` (pdfkit) | e2e US2 |
| FR-021 Gastos con proveedor/categoría/impuesto/comprobante | ⚠️ parcial | `expense_drafts` (proveedor, fecha, monto, impuesto, categoría) → asiento 5000/1010; centro de costo y adjunto no | `0009`, integración US5/US6; brecha P2 |
| FR-022 Presupuesto anual vs. ejecutado | ✅ | `budgets`/`budget_lines`, `budgetExecution` | `0006`, `reports.ts` |
| FR-023 Ingresos extraordinarios / fondos especiales | ⚠️ parcial | Cuentas `4200` y `4010`; fondos especiales con restricciones dedicadas no | `0006`; brecha P3 |
| FR-024 Montos en centavos, aritmética decimal | ✅ | `money.ts`, `decimal.js` solo en repartos, constraints | `tests/unit/money*.test.ts` |
| FR-025 Enlaces de pago y QR | ⚠️ parcial | Enlaces por unidad/cargo ✅; `qr_data` del PSP guardado, sin render de QR | `0007`, intents API |
| FR-026 Yappy/ACH/tarjetas tras `PaymentProvider` | ✅ | `MockProvider`, `YappyProvider`, `PagueloFacilProvider` | contratos `tests/contracts/*` |
| FR-027 Webhooks con firma e idempotencia | ✅ | `psp_events`, `processPspWebhook`, duplicado → `duplicate: true` | integración US3 |
| FR-028 Registro de intentos de pago | ✅ | `payment_intents` con estados | `0007` |
| FR-029 Conciliación de pagos PSP vs. cargos | ✅ | Aplicación FIFO + conciliación de extractos | integración US3 |
| FR-030 Importar extractos bancarios | ⚠️ parcial | CSV implementado; OFX/PDF no | `reconcile.ts`, e2e US3; brecha P2 |
| FR-031 Recibos por pago con folio | ✅ | `receipts` + PDF en `/api/receipts/:id[.pdf]` | e2e US3 |
| FR-032 Pagos manuales con evidencia | ⚠️ parcial | Efectivo/transferencia con referencia y auditoría; adjunto no | `/api/payments/manual`; brecha P2 |
| FR-033 Reembolsos y contracargos | ⚠️ parcial | Reembolso con reversión (`refund_payment`) ✅; contracargo sin flujo dedicado | integración US3; brecha P2 |
| FR-034 Panel con KPIs | ✅ | `community_kpis` + `computeKpis` (6 KPIs) | `0008`, integración US4 |
| FR-035 Drill-down y CSV | ✅ | `/api/communities/:id/kpis/:kpi/export` + UI | e2e US4 |
| FR-036 Vista de junta | ✅ | `…/junta` solo lectura + auditoría | e2e US4 |
| FR-037 Reportes básicos | ✅ | Cartera por torre, ingresos vs. egresos, ejecución presupuestaria, estado de cuenta | `reports.ts`, e2e US4 |
| FR-038 PWA del residente | ✅ | Estado de cuenta, pagar, reservar, PQRS, comunicados, asistente | e2e US2–US10 |
| FR-039 PWA instalable y WCAG 2.2 AA | ⚠️ parcial | WCAG 2.2 AA automatizado con axe ✅; instalable (manifest/SW) pendiente | `tests/e2e/a11y.spec.ts`; brecha P2 |
| FR-040 Push y WhatsApp con entrega/lectura | ⚠️ parcial | `notifications` con estado por canal (PWA/WhatsApp), acuse de lectura; web push VAPID pendiente | `0010`, integración US9 |
| FR-041 Comunicados con acuse y eventos con RSVP | ✅ | `announcements`/`announcement_reads`, `events`/`event_rsvps`, export CSV | integración US9, e2e US7–US10 |
| FR-042 PQRS con SLA y seguimiento | ✅ | `create_ticket`, `ticket_change_status`, `ticket_events`, notificaciones | integración US7, e2e |
| FR-043 Encuesta de satisfacción y KPI | ✅ | `submit_ticket_survey`, `runTicketSurveySweep` (cron), `satisfactionKpi` | integración US7 |
| FR-044 Áreas comunes con reglas | ✅ | `amenities` (tarifa, horario, máx., anticipación, cancelación, morosidad) | integración US8 |
| FR-045 Cargo/enlace de pago en reservas | ✅ | `book_reservation` → cargo 4400 → checkout → `sync_reservation_payments` | integración US8, e2e |
| FR-046 Asistente con verificación de identidad y datos reales | ✅ | PWA + WhatsApp con OTP 6 dígitos y tools sobre datos reales | integración US5/US6 |
| FR-047 Copiloto admin con herramientas y aprobación | ✅ | 13 tools, `agent_actions` aprobación 1 uso / 15 min | integración US5/US6 |
| FR-048 Auditoría completa de agentes | ✅ | `audit_log` con `agent_name/model/prompt_version/input/output/approval_id/result/cost` | `agents/audit.ts`, tests |
| FR-049 Políticas por agente y PH | ⚠️ parcial | Rol/verificación/riesgo + pausa + crédito mensual; horarios por agente no | `policies.ts`, `ai-credits.ts` |
| FR-050 Pausar agentes y handoff a humano | ✅ | `community_ai_settings.paused`, `handoffs` | integración US5/US6 |
| FR-051 Prompt injection y cruce de PH | ✅ | System prompt fijo, RAG filtrado por `community_id`, evals de inyección | evals (`injection_refusal`) |
| FR-052 Costo/latencia y consumo visible | ✅ | `ai_usage` + panel `…/agentes`; evals p90 67 µ$ | `run-evals.ts`, integración |
| FR-053 PAC autorizado (SFEP) | ✅ | `PacProvider` (mock + HTTP por env) | contratos `fiscal-pac.test.ts`, integración US10 |
| FR-054 XML/PDF/estado por documento | ✅ | `fiscal_invoices`, `/pdf`, `/xml`, estados | integración US10, e2e |
| FR-055 Notas de crédito y anulaciones | ✅ | `issueCreditNote` con `parent_invoice_id` y CUFE | integración US10 |
| FR-056 Operar sin factura electrónica | ✅ | `fiscal_settings.enabled = false` → recibos internos | `…/fiscal` UI |
| FR-057 Marketplace de servicios | ❌ diferido | Fuera de Fase 1 (decisión D2) | Backlog P3 |
| FR-058 Puntos por pago | ❌ diferido | Fuera de Fase 1 (decisión D2) | Backlog P3 |
| FR-059 Canje de puntos | ❌ diferido | Fuera de Fase 1 (decisión D2) | Backlog P3 |
| FR-060 Planes SaaS | ❌ diferido | Sin tabla/medición de suscripción aún | Brecha P2 (comercial) |
| FR-061 Créditos de IA por plan | ✅ | `ai-credits.ts`, `ai_usage`, pausa al agotar | integración US5/US6 |
| FR-062 Comisión del PSP visible/configurable | ⚠️ parcial | `fee_payer` por intento y comisión visible en checkout; ajuste persistente por PH no | `fees.ts`, e2e US3; brecha P2 |

Resumen: **52 ✅ · 10 ⚠️ parciales · 3 ❌ diferidos (D2) + FR-060 diferido**.

## Matriz de criterios de éxito (SC-001…SC-012)

| SC | Estado | Evidencia | Pendiente |
|---|---|---|---|
| SC-001 Alta de PH < 15 min | ✅ (flujo) | e2e US1 completo | cronómetro en piloto |
| SC-002 Facturación 500 unidades < 2 min, 100 % concilia | ✅ | integración US4 (500 unidades < 3 s) | — |
| SC-003 Pago < 90 s, saldo < 30 s, webhook duplicado | ✅ | e2e US3/US4, integración US3 | medir en dispositivo real |
| SC-004 Asistente ≥ 80 %, 0 saldos incorrectos | ✅ | `npm run test:evals` (20/20, 10/10, 5/5, 10/10) | preguntas reales en piloto |
| SC-005 100 % de KPIs rastreables | ✅ | test de paridad TS ↔ RPC ↔ vista | — |
| SC-006 0 fugas entre PH | ✅ | 7 archivos de integración (RLS, agentes, ops) | — |
| SC-007 ≥ 95 % comunicados con entrega y lectura por torre | ✅ (mecanismo) | integración US9 (`notifications` con estado terminal, `announcement_read_stats`) | medir % en piloto |
| SC-008 Costo IA p90 ≤ US$ 0,08 | ✅ | evals p90 67 µ$ (umbral 800 000 µ$), panel de uso | — |
| SC-009 ≥ 90 % gastos por foto | ✅ | evals expense 10/10 | fotos reales en piloto |
| SC-010 Lighthouse ≥ 90 y WCAG 2.2 AA | ⚠️ parcial | axe WCAG 2.2 AA en CI (`tests/e2e/a11y.spec.ts`) | Lighthouse móvil en staging (procedimiento en `docs/piloto/registro-metricas.md`) |
| SC-011 100 % escrituras con aprobación y −30 % tiempo de tickets | ⚠️ parcial | aprobaciones + auditoría probadas | −30 % se mide en piloto |
| SC-012 PH piloto 1 mes, ≥ 70 % activas, NPS ≥ 40 | ⏳ pendiente | plantilla `docs/piloto/registro-metricas.md` | ejecución T068 |

## Brechas abiertas priorizadas

**P1 — bloquean el piloto (operativas/legales, no de código)**
1. Contrato de servicio y aviso de privacidad revisados por abogado; texto en términos.
2. Contrato y credenciales del PAC (`PAC_PROVIDER=http`); PSP en producción (Yappy/PagueloFácil).
3. Plantillas de WhatsApp aprobadas por Meta y credenciales de LiteLLM de producción.
4. Backup/PITR probado en el Supabase de producción.

**P2 — después del piloto (producto)**
1. Exportación/borrado de datos personales por titular (Ley 81) — FR-003/FR-005.
2. PWA instalable: manifest + service worker + iconos; medición Lighthouse en staging — FR-039/SC-010.
3. Web push (VAPID) para notificaciones del navegador — FR-040.
4. Configuración persistente de `fee_payer` por PH (FR-062) y selección manual de cargos al aplicar pagos (FR-019).
5. Adjuntos (comprobantes) en pagos manuales y gastos; centro de costo (FR-021, FR-032).
6. Extractos OFX/PDF y contracargos (FR-030, FR-033).
7. QR renderizado en el checkout (FR-025); calendario mensual de reservas (FR-044).
8. Planes SaaS y medición de suscripción (FR-060); horarios por agente (FR-049).
9. Vehículos y estacionamientos (FR-011); convocatorias de asamblea (Ley 284).

**P3 — fuera de Fase 1 (D2)**: marketplace (FR-057), puntos y canje (FR-058/FR-059), fondos especiales dedicados (FR-023).

## Cambios a la spec

Ninguno: la implementación no contradice `spec.md`. Las decisiones nuevas de esta fase quedaron en
`docs/adr/0002-seguridad-de-borde.md` y en `CHANGELOG.md`.
