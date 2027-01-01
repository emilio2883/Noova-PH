# Guion de demo — Noova PH (12 minutos)

Demo para la administradora design partner y su equipo. Todo corre sobre la app real
(`npm run db:reset` + `npm run db:seed` para datos demo, o una PH de staging).

## Antes de empezar (5 min de preparación)

1. `npm run db:start && npm run db:reset && npm run db:seed` (PH Costa del Saber, 2 torres, 12 unidades).
2. Verificar cuentas del seed (tabla en `specs/001-noova-ph-foundation/quickstart.md`).
3. Tener dos ventanas: **Admin** (administradora) y **Residente** (propietaria de A-101).
4. `PAYMENTS_PROVIDER=mock` para el pago simulado. Si hay sandbox del PSP, usar ese en su lugar.

## 0:00–1:00 — El problema

> «Administrar una PH en Panamá son 4 sistemas desconectados: Excel, WhatsApp, el banco y el cuaderno
> de la junta. Noova PH es un solo sistema operativo: libro mayor de doble entrada, pagos, agentes que
> trabajan con datos reales y todo auditado.»

## 1:00–3:00 — Administrar: onboarding y estructura

1. Admin → **+ Nueva comunidad** (`/admin/onboarding`): nombre, moneda, vencimiento (10), mora (10 %),
   fondo (1 %). Mostrar que la BD impone los límites de la Ley 284.
2. **Estructura** (`…/estructura`): pegar CSV de unidades y propietarios → vista previa con errores por
   línea → confirmar → badge **100 %** de coeficientes.
3. **Personas** (`…/personas`): invitar a la propietaria (enlace de un solo uso, 7 días).
   En la ventana Residente: abrir el enlace, crear cuenta, aceptar términos → cae en **Mi espacio**.

## 3:00–5:00 — Cobrar: facturación, estado de cuenta y mora

1. Admin → **Finanzas**: emitir la facturación del mes (ordinarios 100.00 + fondo 1.00) → 1 cargo.
   Mostrar que reemitir es idempotente.
2. Residente → **Estado de cuenta** (`/unidad/<id>`): saldo, movimientos, **PDF** descargable.
3. Admin → **Dashboard**: recaudación, morosidad, caja, fondo; clic en un KPI → **drill-down** →
   export **CSV**. «Cada número sale de asientos del libro mayor; no hay números inventados.»
4. (Opcional) Cron de mora: mostrar el cargo por mora con tope 20 % y sin capitalizar.

## 5:00–6:30 — Pagar: enlace, checkout y recibo

1. Residente → **Pagar en línea** → elegir método → **Pagar**.
2. Checkout `/pagar/<intent>`: monto aplicado, **comisión del PSP visible** (la paga el residente o la
   absorbe la comunidad), total.
3. Pago simulado → **Pago exitoso** → recibo PDF → saldo **US$ 0.00**.
4. «Un webhook duplicado no duplica el pago: es idempotente por clave y por referencia del PSP.»

## 6:30–8:00 — Asistente del residente (WhatsApp y PWA)

1. Residente → **Asistente** (`…/asistente`): preguntar «¿Cuál es el saldo de mi unidad?» → responde con
   el saldo real. Preguntar por el reglamento → cita **documento, versión y página**.
2. «Por WhatsApp el primer contacto pide un OTP de 6 dígitos antes de exponer cualquier dato financiero.»
3. (Si hay canal WhatsApp en staging) mostrar el webhook y el flujo de handoff a humano.

## 8:00–9:30 — Copiloto del administrador con aprobación humana

1. Admin → **Copiloto IA** (`…/agentes`): «Registra el gasto de fumigación por 90 dólares de hoy» →
   el agente prepara el borrador y queda **Pendiente de aprobación**.
2. Abrir la cola de aprobaciones → **Aprobar** → el gasto se contabiliza (D Gastos operativos / C Banco),
   queda en `audit_log` con modelo, prompt y costo, y en `ai_usage`.
3. Pedir un comunicado → se publica como borrador pendiente de aprobación; al aprobar se publica y se
   notifica a los residentes.

## 9:30–11:00 — Operación diaria: PQRS, reservas, comunicados, fiscal

1. Residente → **PQRS**: crear ticket de ascensor → prioridad **Alta**, SLA 24 h; en Admin → cambiar a
   En progreso → Resuelto → Cerrado (cada cambio notifica; historial visible).
2. Admin → **Reservas**: tarifa 50.00 al salón; Residente reserva 18:00–20:00 → **pendiente de pago** →
   pagar → **Confirmada**; cancelar dentro del plazo → **saldo a favor**.
3. Admin → **Comunicados**: publicar aviso; Residente → **Confirmar lectura**; Admin ve **Leído 1/1
   (100 %)** por torre. Evento con RSVP → export CSV de asistentes.
4. Admin → **Facturación fiscal**: configurar RUC/ITBMS → emitir factura → CUFE + XML + PDF →
   nota de crédito. «Con PAC real se envía a la DGI; en demo usamos el PAC simulado determinista.»

## 11:00–12:00 — Transparencia, junta y cierre

1. Admin → **Junta directiva** (solo lectura) y **Auditoría** (bitácora filtrable: humanos, agentes, sistema).
2. Cerrar con las métricas: ≤ 15 min alta de PH (SC-001), facturación 500 unidades < 2 min (SC-002),
   pago en < 90 s (SC-003), asistente ≥ 80 % (SC-004), 0 fugas entre PH (SC-006), WCAG 2.2 AA (SC-010).
3. Siguiente paso: **onboarding de la PH piloto** (ver `docs/runbooks/onboarding-piloto.md`).

## Qué NO prometer en la demo

- Marketplace y puntos (US11–US12): fuera de Fase 1.
- Planes SaaS y cobro por suscripción (FR-060): aún no; los créditos de IA sí se miden.
- Convocatorias/asambleas generadas automáticamente: el asistente **cita** la norma; no las redacta.
- Push web del navegador (VAPID) y plantillas de WhatsApp reales: requieren credenciales y aprobación de Meta.
- Firma de responsabilidad legal: la demo no sustituye asesoría legal.
