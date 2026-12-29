# Data Model — Noova PH (Fase 1)

Todo importe monetario es `amount_cents BIGINT` (centavos de USD/PAB, monedas a la par). Los porcentajes/tasas se guardan en puntos base (`*_bps INTEGER`, 10000 = 100 %). Prohibido `float`/`double precision` en el dominio financiero.

## 1. Tenancy y acceso

```text
organizations (administradora)
  └── communities (PH)  ── RLS boundary ──  towers → units
        ├── memberships (person ↔ community, rol)
        ├── unit_relations (person ↔ unit: owner | tenant)
        └── ...todas las tablas de dominio llevan community_id
```

| Tabla | Columnas clave | Notas |
|---|---|---|
| `organizations` | `id uuid pk`, `name`, `created_at` | Administradora; una persona puede pertenecer a varias |
| `communities` | `id uuid pk`, `org_id fk`, `name`, `legal_name`, `ruc`, `province`, `currency char(3)` (`USD`/`PAB`), `timezone` (`America/Panama`), `due_day smallint 1..28`, `late_fee_bps int default 0 check (late_fee_bps <= 2000)`, `reserve_rate_bps int`, `settings jsonb`, `status` (`trial|active|suspended|churned`), `trial_ends_at` | El tope de 20 % (2000 bps) es duro por Ley 284 art. 28 |
| `towers` | `id`, `community_id`, `name`, `sort_order` | |
| `units` | `id`, `community_id`, `tower_id`, `code` (único por PH), `floor`, `area_m2 numeric(10,2)`, `coefficient_bps int check (coefficient_bps between 0 and 10000)`, `status` | Suma de coeficientes por PH = 10000 (validación de aplicación + constraint diferido) |
| `people` | `id`, `auth_user_id uuid unique`, `full_name`, `email`, `phone_e164`, `locale`, `whatsapp_opt_in_at` | `auth_user_id` referencia `auth.users` |
| `memberships` | `id`, `community_id`, `person_id`, `role` (`org_admin|admin|staff|board_member|owner|tenant|security`), `status`, unique `(community_id, person_id, role)` | RLS: acceso por membresía activa |
| `unit_relations` | `id`, `community_id`, `unit_id`, `person_id`, `kind` (`owner|tenant`), `share_bps int`, `start_date`, `end_date` | Permite copropietarios y varios inquilinos; `share_bps` suma 10000 por unidad y tipo |
| `invitations` | `id`, `community_id`, `email`/`phone`, `role`, `unit_id`, `token_hash`, `expires_at`, `accepted_at`, `created_by` | Token de un solo uso; hash, no token en claro |

**Funciones RLS** (schema `public`, `security definer`, `search_path = ''`):

- `auth_community_ids()` → `setof uuid`: comunidades donde `auth.uid()` tiene membresía activa.
- `auth_has_role(community_id, roles[])` → boolean.
- `auth_unit_ids(community_id)` → unidades visibles: todas si `admin/staff/board_member`; propias si `owner/tenant`.
- Policies: `SELECT/INSERT/UPDATE` por `community_id = any(auth_community_ids())` y rol; `audit_log` solo INSERT vía función; sin DELETE en tablas financieras.

## 2. Libro mayor y facturación

**Principio**: los saldos no se editan; se derivan de asientos. Un cargo, un pago, un gasto, una nota de crédito o un recargo crean una transacción con asientos balanceados (Σ débitos = Σ créditos).

| Tabla | Columnas clave | Notas |
|---|---|---|
| `ledger_accounts` | `id`, `community_id`, `code`, `name`, `type` (`asset|liability|equity|income|expense`), `unit_id nullable`, `is_reserve bool` | Plan de cuentas por PH; cuentas por unidad para cartera |
| `ledger_transactions` | `id`, `community_id`, `kind` (`charge|payment|expense|credit_note|late_fee|adjustment|transfer|payout`), `idempotency_key text`, `created_by`, `created_at`, `metadata jsonb` | `unique (community_id, idempotency_key)`; una transacción no se borra ni se edita |
| `ledger_entries` | `id`, `transaction_id`, `community_id`, `account_id`, `unit_id nullable`, `debit_cents bigint check (>=0)`, `credit_cents bigint check (>=0)`, `memo`, `created_at` | Append-only; constraint `debit_cents = 0 or credit_cents = 0` y trigger de balance por transacción |
| `billing_periods` | `id`, `community_id`, `period char(7)` (`YYYY-MM`), `status` (`draft|issued|closed`), `issued_at`, `closed_at`, `due_date`, unique `(community_id, period)` | |
| `charges` | `id`, `community_id`, `unit_id`, `period_id`, `kind` (`ordinary|extraordinary|reserve|fine|service|other`), `description`, `amount_cents`, `due_date`, `status` (`open|partial|paid|void`), `source_key text` | `unique (community_id, period_id, unit_id, kind, source_key)` para idempotencia de la corrida |
| `charge_items` | `id`, `charge_id`, `community_id`, `concept`, `kind`, `amount_cents`, `quantity numeric`, `unit_price_cents` | Desglose: cuota PH, fondo, seguro, servicios, impuestos |
| `late_fee_runs` | `id`, `community_id`, `run_date`, `period_id`, `total_cents` | Registro de recargos calculados con fecha de corte |
| `budgets` / `budget_lines` | `id`, `community_id`, `year`, `status`; `category_id`, `annual_cents`, `monthly_cents` | Ejecutado vs. presupuestado por categoría |
| `funds` | `id`, `community_id`, `kind` (`reserve`), `target_cents`, `ledger_account_id` | Fondo para Imprevistos vinculado a su cuenta contable |
| `documents` | `id`, `community_id`, `kind` (`regulation|budget|financial_statement|other`), `title`, `version`, `effective_date`, `storage_path`, `sha256` | Reglamento versionado para RAG y citas |

**Vistas**:

- `unit_balances` (security_invoker): `unit_id`, `community_id`, `balance_cents = Σ(debit) − Σ(credit)` de cuentas de cartera de la unidad; `overdue_cents` (solo cargos vencidos).
- `community_kpis`: recaudación del mes, morosidad %, unidades al día, gastos del mes, caja — calculadas desde asientos, nunca desde campos editables.

**Reglas de cálculo**:

- Cuota ordinaria: `presupuesto_mensual × coeficiente_bps / 10000`, redondeo bancario a centavos; la suma de las partes se ajusta contra el total para que no se pierdan centavos (ajuste al último centavo en la unidad de mayor coeficiente).
- Fondo para Imprevistos: línea separada; `reserve_rate_bps` con mínimo 100 bps (1 %) y control en el presupuesto anual (`sum(income + fees) * 1 %`).
- Recargo: `cuota_vencida × min(late_fee_bps, 2000) / 10000 × días_vencidos/días_base` si la PH configura prorrateo; por defecto cargo único del % sobre la cuota vencida. Se registra como transacción `late_fee` con su cuenta de ingreso.
- Aplicación de pagos: FIFO por `due_date`, luego `created_at`; pagos en exceso → `credit_balance` (pasivo) y se aplican a futuros cargos.

## 3. Pagos y conciliación

| Tabla | Columnas clave | Notas |
|---|---|---|
| `payment_intents` | `id`, `community_id`, `unit_id`, `amount_cents`, `method`, `provider`, `status` (`created|pending|succeeded|failed|expired|canceled`), `provider_ref`, `checkout_url`, `expires_at`, `idempotency_key` | Un intento por clic; el monto puede ser total o parcial |
| `payments` | `id`, `community_id`, `unit_id`, `intent_id`, `amount_cents`, `fee_cents`, `fee_payer` (`payer|community|platform`), `net_cents`, `method` (`yappy|ach|card|cash|transfer`), `provider`, `provider_ref`, `status` (`succeeded|refunded|chargeback`), `received_at`, `raw jsonb` | `unique (provider, provider_ref)` |
| `payment_allocations` | `id`, `payment_id`, `charge_id`, `amount_cents` | Suma = `payments.amount_cents - fee_absorbed` |
| `psp_events` | `id`, `provider`, `event_id`, `type`, `payload jsonb`, `signature_ok bool`, `processed_at`, `result` | `unique (provider, event_id)`; se guarda crudo antes de procesar |
| `bank_statements` / `bank_transactions` | `id`, `community_id`, `account_id`, `file_path`, `period`; `date`, `description`, `amount_cents`, `reference`, `matched_payment_id`, `matched_expense_id`, `status` | Importación CSV/OFX; matching manual/asistido |
| `receipts` | `id`, `community_id`, `payment_id`, `folio`, `pdf_path`, `issued_at` | Recibo interno (no fiscal) |
| `fiscal_invoices` | `id`, `community_id`, `charge_id`, `pac`, `status` (`pending|authorized|rejected|voided`), `cufe`, `xml_path`, `pdf_path`, `issued_at`, `payload jsonb` | SFEP/DGI (P2); `charges` y recibos siguen funcionando sin esto |

**Idempotencia**: cada webhook se inserta en `psp_events` con `unique (provider, event_id)`; si ya existe, se responde 200 y no se reprocesa. La creación de pago+asignaciones+asientos va en una función transaccional `apply_payment(p_intent, p_amount, p_fee, p_provider_ref)`.

## 4. Operación comunitaria

| Tabla | Columnas clave |
|---|---|
| `vendors` | `id`, `community_id`, `name`, `tax_id`, `contact`, `category`, `status` |
| `expenses` | `id`, `community_id`, `vendor_id`, `category_id`, `budget_line_id`, `amount_cents`, `tax_cents`, `expense_date`, `status` (`draft|pending_approval|approved|posted|void`), `document_id`, `created_by`, `approved_by`, `approved_at`, `source` (`manual|whatsapp_photo|import`) |
| `tickets` | `id`, `community_id`, `unit_id`, `created_by`, `category`, `priority` (`low|normal|high|urgent`), `subject`, `description`, `status` (`open|assigned|in_progress|waiting_resident|resolved|closed`), `assignee_id`, `sla_due_at`, `resolved_at`, `satisfaction smallint` |
| `ticket_events` | `id`, `ticket_id`, `actor`, `type`, `payload`, `created_at` |
| `amenities` | `id`, `community_id`, `name`, `capacity`, `rules jsonb` (`horario`, `anticipación`, `aforo`, `morosidad`, `tarifa_cents`, `cancelación`) |
| `reservations` | `id`, `community_id`, `amenity_id`, `unit_id`, `person_id`, `starts_at`, `ends_at`, `status` (`held|pending_payment|confirmed|canceled|no_show`), `charge_id`, `total_cents`; exclusion constraint por solapamiento |
| `announcements` | `id`, `community_id`, `title`, `body`, `priority`, `published_at`, `created_by`, `audience` |
| `announcement_reads` | `announcement_id`, `person_id`, `read_at` |
| `events` / `event_rsvps` | evento comunitario y confirmación de asistencia |
| `notifications` | `id`, `community_id`, `person_id`, `channel`, `template`, `payload`, `status` (`queued|sent|delivered|read|failed`), `provider_ref`, `sent_at`, `read_at` |

## 5. Agentes IA

| Tabla | Columnas clave | Notas |
|---|---|---|
| `conversations` | `id`, `community_id`, `person_id nullable`, `channel` (`whatsapp|pwa|admin_web`), `status` (`active|handoff|closed`), `started_at`, `closed_at` | Un hilo por persona/canal/ventana |
| `messages` | `id`, `conversation_id`, `community_id`, `role` (`user|assistant|tool|system`), `content`, `tool_calls jsonb`, `tokens_in`, `tokens_out`, `model`, `cost_cents`, `created_at` | |
| `agent_actions` | `id`, `community_id`, `conversation_id`, `agent` (`noa|admin_copilot|collections|accounting|legal|guardian`), `tool`, `args jsonb`, `risk` (`read|write|money|publish`), `status` (`proposed|pending_approval|approved|rejected|executed|failed|expired`), `approval_by`, `approval_at`, `expires_at`, `result jsonb`, `model`, `prompt_version` | El `approval_id` enlaza con `audit_log` |
| `knowledge_chunks` | `id`, `community_id`, `document_id`, `chunk_index`, `content`, `embedding vector(1024)`, `metadata jsonb` | RAG con filtro obligatorio `community_id`; citas con documento/versión/página |
| `ai_usage` | `id`, `community_id`, `agent`, `model`, `tokens_in`, `tokens_out`, `cost_cents`, `credits`, `created_at` | Base para bolsa de créditos y costo por conversación |
| `ai_credit_ledger` | `id`, `community_id`, `delta`, `reason`, `created_at` | Cargo/abono de créditos del plan |
| `audit_log` | `id`, `community_id`, `actor_type` (`user|agent|system`), `actor_id`, `action`, `entity_type`, `entity_id`, `before jsonb`, `after jsonb`, `metadata jsonb`, `request_id`, `created_at` | Append-only; sin UPDATE/DELETE; índice por `(community_id, created_at)` |

**Política de aprobación (por defecto)**:

- `read` → se ejecuta directo (con scopes de rol).
- `write` (crear ticket, reserva, borrador de gasto/comunicado) → directo si el rol lo permite; se audita.
- `money` (confirmar gasto, anular cargo, aplicar nota de crédito) → `pending_approval`; solo `admin`/`org_admin` aprueba.
- `publish` (comunicado masivo) → `pending_approval` de `admin`/`board_member` según configuración de la PH.
- Toda aprobación expira (15 min) y es de un solo uso; el `args` se muestra textual antes de aprobar.

## 6. SaaS y planes

| Tabla | Columnas clave |
|---|---|
| `plans` | `id`, `code` (`free|pro|volume`), `name`, `price_per_unit_cents`, `included_ai_credits`, `features jsonb` |
| `subscriptions` | `id`, `community_id`/`org_id`, `plan_id`, `status` (`trialing|active|past_due|canceled`), `unit_count`, `current_period_start/end`, `trial_ends_at` |
| `usage_events` | `id`, `subscription_id`, `metric` (`active_units|ai_credits`), `quantity`, `occurred_at` |

Precios de referencia (D5): Free $0 (hasta 15 unidades, sin asistente o con créditos limitados), Pro ~$1.20/unidad/mes (IA incluida con bolsa), Volumen por tramos para administradoras. El detalle comercial vive en `plans`; no se hardcodea en código.

## 7. Fuera de Fase 1 (diseño futuro)

`listings`, `reviews`, `point_accounts`, `point_entries`, `rewards`, `redemptions` (marketplace y fidelización) y `rental_contracts`, `payouts` (alquileres) se diseñan en sus propias specs. El libro mayor de puntos reutiliza el patrón de asientos, pero en una tabla separada `point_entries` con `community_id`.

## 8. Máquinas de estado

- **Cargo**: `open → partial → paid`; `open|partial → void` (nota de crédito, no borrado).
- **Pago**: `intent created → pending → succeeded → (refunded|chargeback)`; `pending → failed|expired`.
- **Gasto**: `draft → pending_approval → approved → posted`; `draft|pending_approval → void`.
- **Reserva**: `held → pending_payment → confirmed → (canceled|no_show)`.
- **Ticket**: `open → assigned → in_progress → waiting_resident → resolved → closed`.
- **Suscripción**: `trialing → active → past_due → canceled`; `suspended` por falta de pago tras gracia.

## 9. Índices y rendimiento

- `ledger_entries (community_id, unit_id, created_at)`; `ledger_entries (transaction_id)`.
- `charges (community_id, period_id, unit_id, status)`; `payments (community_id, received_at desc)`.
- `psp_events (provider, event_id)` único; `bank_transactions (community_id, matched_payment_id)`.
- `messages (conversation_id, created_at)`; `audit_log (community_id, created_at desc)`; `knowledge_chunks` con índice IVFFlat/HNSW sobre `embedding` y prefiltro por `community_id`.
- Vistas materializadas para KPIs solo si la medición lo exige; primero vistas normales con índices.
