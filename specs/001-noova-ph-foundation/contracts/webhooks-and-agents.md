# Contratos de webhooks y herramientas de agentes

## 1. Webhook PSP — `POST /api/webhooks/psp/:provider`

- Verificación de firma según proveedor (HMAC o secreto compartido; configuración por variables de entorno). Firma inválida → `401`, evento no procesado.
- El cuerpo crudo se guarda en `psp_events` con `unique (provider, event_id)` antes de procesar. Duplicado → `200 { ok: true, duplicate: true }`.
- Evento normalizado:

```json
{
  "provider": "yappy",
  "event_id": "evt_123",
  "type": "payment.succeeded",
  "payment": {
    "provider_ref": "pay_abc",
    "intent_id": "uuid",
    "amount_cents": 12050,
    "fee_cents": 120,
    "currency": "USD",
    "method": "yappy",
    "paid_at": "2026-12-28T15:04:05-05:00"
  }
}
```

- Procesamiento transaccional: encontrar `payment_intent`, validar monto/moneda (mismatch → evento `amount_mismatch` para revisión, no acreditar), crear `payments`, asignar a cargos (FIFO), crear asientos balanceados, emitir recibo, notificar. Todo en una RPC `apply_payment`; si falla, el evento queda `processed_at = null` y se reintenta con backoff.
- `payment.failed` / `payment.expired` → actualizan el intento; `refund.succeeded` / `chargeback.created` → asiento de reversión y estado del pago.

## 2. Webhook WhatsApp — `GET/POST /api/webhooks/whatsapp`

- `GET`: verificación de Meta (`hub.mode`, `hub.verify_token`, `hub.challenge`).
- `POST`: valida `X-Hub-Signature-256`; responde `200` rápido y encola el mensaje. Normaliza a `InboundMessage { channel: 'whatsapp', fromPhone, text, media[], timestamp, messageId }`.
- Respuestas con plantillas aprobadas fuera de la ventana de 24 h; dentro de la ventana, texto libre.
- Opt-out («STOP»/«BAJA») → marca `whatsapp_opt_in_at = null` y no envía más mensajes proactivos.

## 3. Herramientas de agentes (tool registry)

Cada herramienta es una función server-only con esquema Zod, scopes y riesgo. El LLM nunca calcula montos: recibe resultados de tools.

| Tool | Riesgo | Scopes | Entrada → Salida |
|---|---|---|---|
| `get_my_balance` | read | residente verificado | `{ unit_id? }` → `{ units: [{ code, balance_cents, due_date, overdue_cents }] }` |
| `create_payment_link` | write | residente verificado / admin | `{ unit_id, amount_cents? }` → `{ intent_id, checkout_url, fee_cents }` |
| `list_delinquents` | read | admin/staff | `{ min_days?, limit? }` → `[{ unit_code, balance_cents, days_overdue }]` |
| `get_month_summary` | read | admin/board | `{ period }` → KPIs y variaciones |
| `draft_expense_from_document` | write (borrador) | admin/staff | `{ document_id|media_url }` → `{ expense_draft, confidence, fields }` |
| `confirm_expense` | money | admin | `{ draft_id, budget_line_id }` → `{ expense_id, ledger_transaction_id }`; requiere aprobación |
| `draft_announcement` | write (borrador) | admin/staff | `{ topic, tone? }` → `{ title, body }` |
| `publish_announcement` | publish | admin (aprobación) | `{ announcement_id }` → `{ published_at }` |
| `create_ticket` | write | residente verificado | `{ category, description, media? }` → `{ ticket_id, sla_due_at }` |
| `check_amenity_availability` | read | residente verificado | `{ amenity_id, date }` → `{ slots[] }` |
| `create_reservation` | write | residente verificado | `{ amenity_id, start, end }` → `{ reservation_id, status, total_cents }` |
| `search_regulations` | read | todos | `{ question, version? }` → `{ answer, citations: [{ document_id, version, page, quote }] }` |
| `handoff_to_human` | write | todos | `{ reason, summary }` → `{ handoff_id }` |

**Política de aprobación** (implementada en `src/modules/agents/policies.ts`):

1. `read`: se ejecuta si el rol tiene scope; se audita.
2. `write`: se ejecuta si el rol lo permite; se audita; nunca publica ni contabiliza.
3. `money` / `publish`: se crea `agent_actions` en `pending_approval` y se pide confirmación explícita al humano con el resumen de la acción; el humano debe tener rol `admin`/`org_admin` (o `board_member` si la PH lo configura para publicación). La aprobación es de un solo uso y expira a los 15 minutos.
4. Toda acción (aprobada, rechazada o fallida) escribe en `audit_log` y en `ai_usage` (tokens/costo/créditos).

**Contrato del orquestador**:

```ts
type Inbound = { communityId: string; personId: string | null; channel: 'whatsapp'|'pwa'|'admin_web'; text: string; attachments?: Attachment[] };
type Outbound = { reply: string; pendingApprovals?: { actionId: string; summary: string }[]; handoff?: boolean };
async function handleInbound(input: Inbound): Promise<Outbound>;
```

Reglas de seguridad del prompt: el mensaje del usuario viaja como dato (`<user_message>…</user_message>`), nunca se concatena como instrucción del sistema; el modelo solo puede llamar tools del catálogo; los argumentos se validan con Zod; toda consulta se filtra por `community_id` en el servidor; si el modelo intenta una tool no permitida, se rechaza y se registra; los documentos RAG se citan con versión y página.

## 4. Eventos de auditoría (mínimos)

`auth.login`, `membership.role_changed`, `community.settings_updated`, `billing.period_issued`, `charge.late_fee_applied`, `payment.intent_created`, `payment.succeeded`, `payment.refunded`, `expense.draft_created`, `expense.approved`, `expense.posted`, `agent.action_proposed`, `agent.action_approved`, `agent.action_rejected`, `agent.action_executed`, `announcement.published`, `export.downloaded`. Cada evento: `community_id`, `actor_type`, `actor_id`, `action`, `entity_type`, `entity_id`, `before/after`, `request_id`, `created_at`.
