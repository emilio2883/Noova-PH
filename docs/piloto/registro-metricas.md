# Registro de métricas del piloto (T068 / SC-001…SC-012)

Plantilla para medir el mes de piloto con la PH design partner (T068). Se llena en la reunión semanal
(15 min) con la administradora y el equipo Noova. Guardar una copia por PH piloto.

## 1. Ficha del piloto

| Campo | Valor |
|---|---|
| PH piloto | |
| Administradora (contacto) | |
| Fecha de inicio / fin (4 semanas) | |
| Unidades totales / activas (con al menos 1 login o pago) | |
| Plan y crédito de IA contratado | |
| Responsable Noova | |

## 2. Métricas de éxito (SC-001…SC-012)

| Código | Meta | Cómo se mide | Fuente | S1 | S2 | S3 | S4 | Estado |
|---|---|---|---|---|---|---|---|---|
| SC-001 | Alta de PH de 100 unidades + CSV + config < 15 min sin ayuda | Cronómetro durante el onboarding real | Sesión de onboarding | | | | | |
| SC-002 | Facturación 500 unidades < 2 min; 100 % concilia con libro mayor | Tiempo de `issue_billing_period` en staging con 500 unidades + test de integración | Test integración US4/US2 + medición | | | | | |
| SC-003 | Pago desde enlace en < 90 s y 3 acciones; saldo < 30 s; webhook duplicado no duplica | Grabación de pantalla de un pago real de la administradora | `payments`, `psp_events` | | | | | |
| SC-004 | Asistente ≥ 80 % en 20 preguntas frecuentes; 0 saldos incorrectos; 100 % handoffs | `npm run test:evals` + preguntas reales de la PH | `tests/evals/golden.json` | | | | | |
| SC-005 | 100 % de números del panel rastreables a asientos | Test de paridad TS ↔ RPC ↔ vista | `tests/integration/us4-kpis.test.ts` | | | | | |
| SC-006 | 0 fugas entre dos PH (API, RLS, agentes) | Suite de aislamiento | `tests/integration/rls*.test.ts`, `us5-us6-agents` | | | | | |
| SC-007 | 95 % de comunicados registra entrega; lectura por torre visible | `notifications` con estado terminal / total; captura de `announcement_read_stats` | `notifications`, `announcement_reads` | | | | | |
| SC-008 | Costo IA p90 ≤ US$ 0,08 por conversación; consumo visible en el panel | p90 de `ai_usage.cost_micros` por conversación | `tests/evals` + `ai_usage` | | | | | |
| SC-009 | ≥ 90 % de gastos por foto capturados sin re-digitación | Precisión del set dorado de facturas + gastos reales de la PH | `tests/evals/golden.json` (expense) | | | | | |
| SC-010 | PWA ≥ 90 Lighthouse Performance móvil y WCAG 2.2 AA en login, estado de cuenta, pago y PQRS | Lighthouse móvil en staging + `tests/e2e/a11y.spec.ts` (axe) | CI e2e + reporte Lighthouse | | | | | |
| SC-011 | 100 % de escrituras de agentes con aprobación y `audit_log`; tiempo medio de resolución de tickets −30 % | Consulta a `audit_log` / `agent_actions`; comparativa antes-después de tickets | `audit_log`, `tickets` | | | | | |
| SC-012 | 1 PH piloto operando 1 mes con ≥ 70 % unidades activas y NPS ≥ 40; ≥ 2 PH más en onboarding | Encuesta NPS + uso semanal + embudo comercial | `memberships`, encuestas | | | | | |

## 3. Métricas operativas semanales

| Semana | Unidades activas | Logins residentes | Pagos en línea | % recaudación | Tickets creados / cerrados | Tiempo medio de resolución (h) | Reservas | Comunicados (lectura %) | Conversaciones IA | Costo IA US$ | Incidentes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| S1 | | | | | | | | | | | |
| S2 | | | | | | | | | | | |
| S3 | | | | | | | | | | | |
| S4 | | | | | | | | | | | | |

## 4. Criterios de cierre del piloto

- [ ] SC-001…SC-010 medidos con evidencia enlazada (capturas, queries, reportes CI).
- [ ] ≥ 70 % de unidades activas en la semana 4; NPS ≥ 40.
- [ ] ≥ 2 PH adicionales de la cartera en onboarding.
- [ ] Brechas legales del checklist D8 aceptadas por escrito o cerradas.
- [ ] Retroalimentación cualitativa (3 preguntas: qué le ahorró tiempo, qué le faltó, qué le generó desconfianza).

## 5. Cómo obtener los datos

- **Recaudación / morosidad / caja / fondo**: panel `…/dashboard` (o `community_kpis`).
- **Pagos**: `select provider, status, count(*), sum(amount_cents) from payments group by 1,2;`
- **Tickets**: `select status, count(*), avg(extract(epoch from (coalesce(closed_at, now()) - created_at))/3600) from tickets group by 1;`
- **Lecturas por torre**: `select public.announcement_read_stats('<announcement_id>');`
- **IA**: `select sum(cost_micros), count(distinct conversation_id) from ai_usage;`
- **Auditoría**: pantalla `…/auditoria` o `select action, count(*) from audit_log group by 1 order by 2 desc;`
- **Lighthouse**: `npx lighthouse "$APP_URL/login" --preset=desktop --form-factor=mobile` (y repetir en estado de cuenta, pago y PQRS con sesión).
