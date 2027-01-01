# Checklist legal — salida a piloto (D8 / T066)

> **Aviso**: este documento es una guía de verificación de producto, no asesoría legal. Antes de
> operar con una PH real, un abogado panameño debe validar el contrato de servicio, el aviso de
> privacidad y el esquema de facturación. Las citas normativas provienen de `spec.md`, `research.md`
> y la constitución; no se inventan artículos.

## 1. Ley 284 de 2022 — Régimen de Propiedad Horizontal

| Obligación / regla | Cómo la aplica Noova PH | Evidencia técnica | Estado |
|---|---|---|---|
| Recargo por mora ≤ 20 % | Constraint en `communities.late_fee_bps ≤ 2000`; validación en TS y RPC `run_late_fees` | `0001_tenancy.sql`, `src/modules/billing/late-fees.ts`, tests unit/integración | ✅ |
| Fondo para Imprevistos ≥ 1 % anual | `reserve_rate_bps ≥ 100`; cuenta contable separada `4010` (`is_reserve`); presupuesto exige línea de fondo | `0001_tenancy.sql`, `0006_billing.sql`, `src/modules/billing/budget.ts` | ✅ |
| Día de vencimiento 1–28 | `due_day between 1 and 28` en BD y formulario de onboarding | `0001_tenancy.sql`, e2e US1 | ✅ |
| Convocatorias, quórum, asambleas (10–20 días, segunda convocatoria) | El asistente cita la Ley 284 y el reglamento de la PH con documento/versión/página; no genera convocatorias | `src/modules/agents/rag.ts`, evals SC-004 | ⚠️ parcial (citas sí; generación de convocatorias es backlog) |
| Deberes del administrador / transparencia | Panel admin + vista de junta + `audit_log` append-only | US4, `0004_audit.sql` | ✅ |

## 2. Ley 81 de 2019 — Protección de Datos Personales

| Aspecto | Cómo lo cubre el producto | Evidencia | Estado |
|---|---|---|---|
| Base de tratamiento y consentimiento | Aceptación de términos con fecha al aceptar invitación (`accept_invitation`); opt-in explícito de WhatsApp (`whatsapp_opt_in_at`) | `0005_us1_community.sql`, `0009_agents.sql` | ✅ |
| Minimización | Solo nombre, correo, teléfono y relación con la unidad; el residente ve solo su unidad | RLS `0002_rls.sql`, tests de aislamiento | ✅ |
| Seguridad de los datos | RLS multi-tenant, MFA para admin/staff/junta, auditoría append-only, CSP/headers, rate-limit | `check:rls`, `tests/unit/security.test.ts`, integración | ✅ |
| Aviso de privacidad publicado | Texto de términos debe incluir aviso de privacidad antes del piloto | — | ⚠️ pendiente (legal) |
| Derechos de acceso / rectificación / supresión | No hay flujo de exportación/borrado de datos personales por titular | — | ⚠️ brecha conocida — backlog P2 |
| Retención y borrado | Política a definir con la administradora (la auditoría es append-only por diseño) | — | ⚠️ pendiente (legal) |

## 3. SFEP / DGI — Facturación electrónica

| Aspecto | Cómo lo cubre el producto | Evidencia | Estado |
|---|---|---|---|
| RUC válido del emisor | `isValidRuc` + validación al activar facturación; RUC inválido → PAC rechaza | `src/modules/fiscal/fiscal.ts`, `fiscal-settings` API | ✅ |
| ITBMS en bps (0–2000) | `itbms_bps between 0 and 2000`; descomposición con ITBMS incluido en centavos | `0009/0010`, `tests/unit/ops-domain.test.ts` | ✅ |
| PAC autorizado | Interfaz `PacProvider` (mock determinista + HTTP con `PAC_PROVIDER=http`); contrato con el PAC es acuerdo comercial | `src/modules/fiscal/pac.ts`, `tests/contracts/fiscal-pac.test.ts` | ⚠️ integración real pendiente de contrato |
| XML / PDF / estado por documento | `fiscal_invoices.xml`, `renderInvoicePdf`, estados `draft/sent/authorized/rejected/cancelled` | `0010_ops.sql`, `src/lib/pdf/invoice-pdf.ts` | ✅ |
| Notas de crédito / anulaciones | `issueCreditNote` con `parent_invoice_id`, CUFE propio y trazabilidad | `src/lib/fiscal/invoices.ts`, integración US10 | ✅ |
| Operar sin factura electrónica | Modo recibos internos cuando `fiscal_settings.enabled = false` | `fiscal_settings`, UI `…/fiscal` | ✅ |
| Conservación de documentos | Retención legal de comprobantes (validar plazo con contador) | — | ⚠️ pendiente (legal) |

## 4. Otros frentes

- **Contrato de servicio**: términos, nivel de servicio, tratamiento de datos como encargado
  (la administradora es responsable; Noova PH encargado) — redactar antes del piloto.
- **PSP**: contrato Yappy Comercial / PagueloFácil, comisión trasladada o absorbida (FR-062) documentada
  en el checkout.
- **Seguros / responsabilidad**: validar con la administradora.

## 5. Checklist de salida a piloto

- [ ] Contrato de servicio y aviso de privacidad revisados por abogado.
- [ ] Términos aceptados en la app incluyen el aviso de privacidad.
- [ ] Phishing/seguridad: MFA activo en la cuenta de la administradora y de la junta.
- [ ] Recargo y fondo configurados dentro de los límites legales (la BD lo impone).
- [ ] Facturación electrónica: o activa con PAC contratado, o modo recibos internos confirmado.
- [ ] Política de retención/borrado definida y responsable de atender solicitudes de titulares.
- [ ] Brechas abiertas (`docs/specification` → `convergence.md`) aceptadas por escrito para el piloto.
