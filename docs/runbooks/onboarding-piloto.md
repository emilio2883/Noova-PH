# Runbook — Onboarding de la PH piloto (T066)

Guía operativa paso a paso para dejar una PH real operando en Noova PH durante el piloto.
Pensada para quien administra la plataforma (no para el administrador de la PH).

> Tiempo estimado: 45–60 min de configuración + 15 min de verificación. Lo que no se prueba con
> datos reales del piloto, no se anuncia como disponible.

## 0. Prerrequisitos

| Requisito | Nota |
|---|---|
| Proyecto Supabase de staging/producción | Migraciones `0001`–`0010` aplicadas (`supabase db push` o CI) |
| Cuenta de la administradora | Rol `org_admin` al registrarse y crear su primera PH |
| Dominio de la app con HTTPS | `APP_URL` apunta al dominio público (los enlaces de invitación/pago salen de ahí) |
| Credenciales del PSP | Yappy Comercial y/o PagueloFácil en sandbox primero; producción solo con contrato |
| Credenciales del PAC | `PAC_PROVIDER=http`, `PAC_API_URL`, `PAC_API_KEY` (pedir al PAC al firmar el contrato) |
| LiteLLM / Huawei Cloud MaaS | `LITELLM_BASE_URL`, `LITELLM_API_KEY`, `AGENT_MODEL`, `AGENT_FALLBACK_MODEL`, `AGENT_VISION_MODEL` |
| WhatsApp Cloud API | `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` y plantillas aprobadas |
| Cron runner | Llamadas diarias a `/api/cron/late-fees` y `/api/cron/ticket-surveys` con `Authorization: Bearer <CRON_SECRET>` |

## 1. Variables de entorno y secretos

1. Copiar `.env.example` → `.env.local` (o cargar en el proveedor de hosting). Nunca commitear valores.
2. En producción: `PAYMENTS_PROVIDER=yappy|paguelofacil`, `ALLOW_MOCK_PAYMENTS` ausente, `PAC_PROVIDER=http`,
   `SUPABASE_SERVICE_ROLE_KEY` solo en el servidor, `CRON_SECRET` aleatorio (≥ 32 bytes).
3. Verificar cabeceras de seguridad tras el despliegue:
   `curl -sI "$APP_URL/login" | grep -iE "content-security-policy|x-frame-options|strict-transport"`.
4. Verificar rate-limit: `curl -s -o /dev/null -w "%{http_code}\n" "$APP_URL/api/communities"` no debe ser 5xx
   (el 401/403 es esperado sin sesión; el 429 aparecerá si se abusa del endpoint).

## 2. Registro de la administradora y MFA (Art. IX)

1. La administradora se registra en `/registro` con su correo corporativo.
2. Activar MFA (TOTP) en `/mfa` — obligatorio para `admin`, `staff` y `board_member` (FR-004).
3. Confirmar que `audit_log` registra el alta y la activación de MFA (tabla `…/auditoria`).

## 3. Crear la PH (`/admin/onboarding`)

1. Nombre legal de la PH, provincia, moneda (USD/PAB), **día de vencimiento 1–28**, recargo por mora
   (máx. 2000 bps = 20 % — Ley 284/2022) y tasa del Fondo para Imprevistos (mín. 100 bps = 1 %).
2. El sistema crea el plan contable por defecto (`1100/1010/4000/4010/4200/4300/5000/5100`), los ajustes
   de IA (`community_ai_settings`) y las áreas comunes base (`Salón de eventos`).
3. Guardar el `community_id` (aparece en la URL `/admin/<community_id>/…`).

## 4. Estructura: torres, unidades y coeficientes (`/admin/<id>/estructura`)

1. Cargar el CSV con columnas `torre, unidad, área, coeficiente, propietario, email, teléfono`
   (el coeficiente admite `%` o bps; la suma debe dar 100 % ± tolerancia configurada).
2. Revisar la vista previa (errores por fila con número de línea) y confirmar.
3. Verificar el badge de coeficiente (100 %) y que aparezcan todas las torres/unidades.
4. Opcional: cargar el reglamento de copropiedad en `…/agentes` (documento + versión) para que el
   asistente cite artículo, documento y página (FR-012).

## 5. Personas e invitaciones (`/admin/<id>/personas`)

1. Invitar propietarios/inquilinos por correo (rol `owner` / `tenant`, unidad asociada) y a la junta
   (`board_member`, solo lectura del panel y auditoría).
2. El enlace de invitación es de un solo uso, expira en 7 días y solo se guarda su hash SHA-256.
3. El invitado crea su cuenta, acepta los términos (con fecha registrada) y queda vinculado a su unidad.
4. Verificar que el residente ve **solo** su unidad y los asientos comunitarios (sin datos de otras unidades).

## 6. Facturación, presupuesto y mora

1. `…/finanzas`: emitir la facturación del mes (ordinarios + fondo). El reparto por coeficiente es
   determinista (método del mayor residuo) y la emisión es idempotente por período.
2. Cargar el presupuesto anual por categoría para habilitar ejecutado vs. presupuestado.
3. Configurar el cron diario de mora:
   `POST $APP_URL/api/cron/late-fees` con `Authorization: Bearer $CRON_SECRET` (06:00 America/Panama).
   El recargo respeta el tope legal y no capitaliza (un solo cargo de mora por cargo origen).
4. Revisar el estado de cuenta de una unidad (pantalla + PDF) y el dashboard (KPIs ↔ libro mayor).

## 7. Pagos

1. **En línea**: configurar `PAYMENTS_PROVIDER` y credenciales del PSP; registrar la URL pública de webhook
   (`$APP_URL/api/webhooks/psp/yappy` o `/paguelofacil`) en el portal del PSP.
2. Probar en sandbox un pago completo (enlace → checkout con comisión visible → webhook → recibo → saldo 0)
   y un webhook duplicado (debe responder `200 { duplicate: true }` sin duplicar el pago).
3. **Manual** (efectivo/transferencia): usar `…/finanzas` o el estado de cuenta; queda en `audit_log`.
4. **Conciliación** (`…/conciliacion`): importar el extracto CSV del banco y confirmar coincidencias.

## 8. Agentes (asistente del residente y copiloto)

1. Configurar `LITELLM_*` (o dejar `AGENT_LLM=mock` solo en staging) y probar una conversación desde
   `/mi-espacio/<id>/asistente` con una pregunta de saldo (debe usar datos reales y citar fuentes).
2. WhatsApp: registrar el webhook `$APP_URL/api/webhooks/whatsapp` con el `WHATSAPP_VERIFY_TOKEN` y el
   `WHATSAPP_APP_SECRET`; crear y aprobar las plantillas de mensaje en Meta.
   El primer contacto exige **OTP de 6 dígitos** antes de exponer datos (FR-046).
3. Probar el copiloto admin (`/admin/<id>/agentes`): pedir un gasto y un comunicado; ambos quedan
   **pendientes de aprobación humana** (cola de aprobaciones, un solo uso, 15 min) y todo va a `audit_log`.
4. Revisar el consumo de créditos de IA (`ai_usage`) y ajustar el crédito mensual si hace falta.

## 9. Operación P2: PQRS, reservas, comunicados y fiscal

1. `…/reservas`: revisar reglas/tarifas de cada área (horario, máx. horas, anticipación, cancelación).
   Probar una reserva con tarifa → pago → confirmación → cancelación con saldo a favor.
2. `…/comunicados`: publicar un comunicado normal y uno urgente; verificar acuse de lectura por torre y
   la entrega de notificaciones registrada.
3. `…/fiscal`: cargar RUC + razón social + ITBMS (bps) y activar; emitir la factura de un cargo, descargar
   XML/PDF y emitir una nota de crédito. Sin configuración fiscal, la PH opera con recibos internos (FR-056).
4. Cron de encuestas: `POST $APP_URL/api/cron/ticket-surveys` diario (envía encuesta a tickets cerrados
   hace ≥ 24 h).

## 10. Verificación de salida (checklist)

- [ ] Administradora con MFA activo; junta invitada en solo lectura.
- [ ] Suma de coeficientes = 100 % (± tolerancia) y CSV sin errores.
- [ ] Facturación del mes emitida; saldo de una unidad = suma de sus asientos.
- [ ] Dashboard: KPIs cuadran con el libro mayor; drill-down y CSV funcionan.
- [ ] Pago sandbox completo + webhook duplicado idempotente + recibo PDF.
- [ ] Asistente responde con dato real y cita del reglamento; copiloto pide aprobación.
- [ ] Comunicado con acuse por torre; reserva con tarifa confirmada tras pago.
- [ ] Factura electrónica autorizada (o modo recibos internos si aún no hay PAC).
- [ ] Cabeceras de seguridad presentes; `npm run check:rls` verde en CI; `audit_log` con eventos de la jornada.
- [ ] Respaldos de Supabase activos y probados (`supabase db dump` o backup gestionado).

## 11. Soporte y rollback

- **Incidente de datos**: no editar montos a mano; anular con nota de crédito o reembolso (asiento de reversión).
- **Webhook caído**: los eventos quedan en `psp_events`; reenviar desde el PSP (idempotencia por clave y referencia).
- **Migración fallida**: las migraciones son aditivas; restaurar backup PITR de Supabase y reportar en el ADR del cambio.
- **Contacto de escalamiento**: registrar en el canal del piloto quién atiende (administradora ↔ equipo Noova).
