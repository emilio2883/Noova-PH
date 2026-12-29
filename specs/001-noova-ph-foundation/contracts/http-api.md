# Contratos HTTP — Noova PH (Fase 1)

Convenciones: JSON; autenticación por sesión Supabase (cookie) para la UI y `Authorization: Bearer` para integraciones internas; todas las respuestas de error usan `{ error: { code, message, details? } }`; los IDs son UUID; los montos van en enteros `amount_cents` y moneda explícita; fechas ISO-8601 con zona `America/Panama` en la capa de negocio. Todos los endpoints validan `community_id` contra la membresía del usuario (nunca se confía en el body).

## 1. Comunidades y estructura

| Método | Ruta | Descripción |
|---|---|---|
| `POST` | `/api/communities` | Crea una PH (nombre, datos legales, moneda, día de vencimiento). Devuelve `community_id`. |
| `GET` | `/api/communities/:id` | Detalle y configuración (solo miembros). |
| `PATCH` | `/api/communities/:id` | Actualiza configuración (admin). Cambios de `late_fee_bps` > 2000 se rechazan. |
| `POST` | `/api/communities/:id/towers` | Crea torre. |
| `POST` | `/api/communities/:id/units` | Crea unidad. |
| `POST` | `/api/communities/:id/units/import` | Importa CSV; `multipart/form-data`; responde `{ preview, errors[] }` o aplica con `?confirm=true`. |
| `POST` | `/api/communities/:id/invitations` | Invita por email/WhatsApp con rol y unidad (opcional). |
| `POST` | `/api/invitations/:token/accept` | Acepta invitación; crea/vincula cuenta. |
| `GET` | `/api/communities/:id/people` | Lista personas y roles. |
| `PATCH` | `/api/communities/:id/memberships/:id` | Cambia rol/estado (admin). |

## 2. Facturación y finanzas

| Método | Ruta | Descripción |
|---|---|---|
| `POST` | `/api/communities/:id/billing-periods` | Crea período (`YYYY-MM`) en borrador. |
| `POST` | `/api/communities/:id/billing-periods/:periodId/issue` | Ejecuta la facturación (idempotente). Respuesta: `{ charges_created, total_cents, skipped_existing }`. |
| `GET` | `/api/communities/:id/billing-periods/:periodId` | Resumen del período y cargos por unidad. |
| `GET` | `/api/units/:unitId/statement?from=&to=` | Estado de cuenta: saldo inicial, movimientos, saldo final, enlaces a documentos. |
| `GET` | `/api/units/:unitId/statement.pdf` | PDF del estado de cuenta. |
| `POST` | `/api/communities/:id/charges` | Cargo manual (extraordinaria, multa, servicio). |
| `POST` | `/api/communities/:id/credits` | Nota de crédito/anulación (genera asiento de reversión; requiere motivo). |
| `POST` | `/api/communities/:id/late-fees/run` | Calcula y publica recargos con fecha de corte. |
| `GET` | `/api/communities/:id/budget` / `PUT` | Presupuesto anual y líneas; valida fondo ≥ 1 %. |
| `GET` | `/api/communities/:id/dashboard?period=` | KPIs derivados del libro mayor. |
| `GET` | `/api/communities/:id/reports/:report` | Reportes básicos (morosidad, ingresos/egresos, presupuesto). `format=csv` opcional. |

**Reglas**: `issue` y `late-fees/run` requieren `Idempotency-Key`; un segundo llamado con la misma clave devuelve el resultado anterior. Las fechas de corte se calculan en `America/Panama`.

## 3. Pagos

| Método | Ruta | Descripción |
|---|---|---|
| `POST` | `/api/payments/intents` | Body: `{ unit_id, amount_cents?, charge_ids? , method, fee_payer? }`. Crea intento y devuelve `checkout_url`/QR y comisión. |
| `GET` | `/api/payments/intents/:id` | Estado del intento. |
| `POST` | `/api/payments/:id/refund` | Reembolso (admin, con motivo). |
| `GET` | `/api/payments` | Lista filtrable por estado/método/fecha. |
| `GET` | `/api/receipts/:id.pdf` | Recibo interno. |
| `POST` | `/api/communities/:id/bank-statements` | Importa extracto y devuelve propuestas de conciliación. |
| `POST` | `/api/communities/:id/reconciliations/:id/confirm` | Confirma una coincidencia banco ↔ pago/egreso. |

**Proveedores**: `PaymentProvider` (interfaz en `src/modules/payments/providers/types.ts`):

```ts
interface PaymentProvider {
  readonly id: 'yappy' | 'paguelofacil' | 'tilopay' | 'ach' | 'mock';
  createIntent(input: CreateIntentInput): Promise<PaymentIntentResult>;
  parseWebhook(req: WebhookRequest): Promise<NormalizedPspEvent>; // verifica firma
  refund(paymentRef: string, amountCents: number): Promise<RefundResult>;
}
```

## 4. Operación

| Método | Ruta | Descripción |
|---|---|---|
| `POST/GET` | `/api/communities/:id/tickets` | Crea/listа PQRS. |
| `PATCH` | `/api/tickets/:id` | Cambia estado/prioridad/asignado (staff); genera evento y notificación. |
| `GET/POST` | `/api/communities/:id/amenities` | Áreas comunes y reglas. |
| `POST` | `/api/communities/:id/reservations` | Crea reserva `held`; valida reglas y conflicto. |
| `POST` | `/api/reservations/:id/pay` | Genera intento de pago y confirma al recibir webhook. |
| `POST/GET` | `/api/communities/:id/announcements` | Publica/lista comunicados. |
| `POST` | `/api/announcements/:id/read` | Marca lectura (idempotente por persona). |
| `POST` | `/api/events/:id/rsvp` | Confirma asistencia. |

## 5. Agentes y chat

| Método | Ruta | Descripción |
|---|---|---|
| `POST` | `/api/chat` | Body: `{ conversation_id?, message, channel: 'pwa'|'admin_web', attachments? }`. Procesa con el orquestador y devuelve `{ reply, pending_approvals[] }`. |
| `GET` | `/api/conversations/:id` | Historial (dueño de la conversación o staff autorizado). |
| `POST` | `/api/agent-actions/:id/approve` / `reject` | Aprueba/rechaza una acción pendiente (rol suficiente, no expirada). |
| `GET` | `/api/communities/:id/ai-usage` | Consumo de créditos, costo y límites. |
| `POST` | `/api/communities/:id/documents` | Sube/versiona reglamento u otro documento; dispara ingesta RAG. |

## 6. Códigos de error

`400 VALIDATION_ERROR` · `401 UNAUTHENTICATED` · `403 FORBIDDEN` · `404 NOT_FOUND` (también para recursos de otra PH, sin filtrar existencia) · `409 CONFLICT` (idempotencia/estado) · `422 DOMAIN_RULE` (p. ej. recargo > 20 %, coeficientes ≠ 100 %) · `429 RATE_LIMITED` · `500 INTERNAL`.
