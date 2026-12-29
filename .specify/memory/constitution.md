# Constitución de Noova PH

**Versión**: 1.0.0 | **Ratificada**: 2026-12-28 | **Última enmienda**: 2026-12-28

Noova PH es el sistema operativo para comunidades residenciales (propiedad horizontal) de Noova Group. Esta constitución rige cómo se especifica, diseña, construye y opera el producto. Ninguna spec, plan, tarea o agente puede contradecirla sin una excepción documentada y aprobada.

## Principios fundamentales

### I. Aislamiento multi-tenant (NO NEGOCIABLE)
Cada PH es un límite de datos. Toda tabla de dominio incluye `community_id`; las políticas RLS se aplican en la base de datos, no solo en la aplicación; los agentes y endpoints usan el contexto del usuario autenticado y nunca aceptan `community_id` sin autorización. Un test de aislamiento entre dos comunidades es gate obligatorio en cada PR que toque datos o agentes.

### II. Dinero exacto y trazable
Los montos se almacenan en enteros (centavos, `amount_cents BIGINT`) y se calculan con aritmética decimal; nunca `float`. Todo cargo, pago, nota de crédito, recargo o punto genera un asiento inmutable en un libro mayor; el saldo de una unidad es siempre la suma de sus asientos y debe conciliar con la cuenta bancaria. Los webhooks y reintentos son idempotentes por `idempotency_key`.

### III. Agentes con permiso mínimo y aprobación humana en lo irreversible
Cada agente declara sus herramientas, datos y límites. Puede leer y proponer; para mover dinero, modificar saldos, emitir documentos fiscales, publicar comunicados masivos o cerrar una votación requiere confirmación explícita de un humano con rol suficiente (o una política aprobada y versionada). Toda acción queda en un `audit_log` append-only: actor, rol, agente, modelo, versión del prompt, entrada, salida, aprobación y resultado. El agente propone; los gates deterministas deciden.

### IV. Cumplimiento panameño primero
El producto se diseña para la Ley 284 de 2022 (régimen de propiedad horizontal), la Ley 81 de 2019 (protección de datos personales) y el Sistema de Facturación Electrónica de Panamá (DGI/PAC). Las reglas legales (cuotas, recargo máximo 20 %, Fondo para Imprevistos ≥ 1 % anual, quórum y mayorías de asamblea, convocatorias, notificación a acreedores) se implementan como reglas explícitas, configurables por PH y con fuente normativa. El asistente legal cita artículo y reglamento; no inventa y deriva a un abogado matriculado cuando corresponde.

### V. Test-First (NO NEGOCIABLE)
Ninguna regla de negocio se escribe sin un test que falle primero: cálculo de cuotas, mora, fondos, puntos, aplicación de pagos, RLS, herramientas de agentes. Las integraciones externas se prueban con contract tests contra sandbox o dobles de prueba. Los flujos críticos (pagar, cargar gasto, conciliar, reservar) tienen e2e en Playwright. Si no está en un test y no corre en CI, no está protegido.

### VI. Simplicidad y foco (YAGNI)
Una fase = un resultado vendible. El MVP resuelve el bucle «administrar → cobrar → transparentar → atender» para una PH; marketplace, fidelización, alquileres y comercio local se especifican pero no bloquean el lanzamiento. Máximo tres superficies por fase. Toda funcionalidad se traza a una historia de usuario; lo que no se puede probar de forma independiente, se recorta.

### VII. Resident-first: móvil y WhatsApp primero
El residente hace lo esencial sin descargar una app: PWA y WhatsApp. La app Flutter es para uso intensivo y experiencias nativas. Español panameño por defecto, i18n ES/EN desde el modelo de datos. Accesibilidad WCAG 2.2 AA; objetivos táctiles ≥ 44 px; tiempos percibidos < 2 s en 4G.

### VIII. Observabilidad y auditoría desde el día 1
Logs estructurados con `community_id`, `request_id` y `actor`; métricas de negocio (recaudación, mora, % de pagos conciliados, tiempo de primera respuesta, costo por conversación de IA); trazas de cada acción de agente. Todo número de un dashboard debe poder rastrearse hasta sus movimientos. La junta directiva puede consultar el registro de auditoría de su PH.

### IX. Seguridad y privacidad por diseño
Minimización de datos personales; cifrado en tránsito y en reposo; secretos solo en gestor; MFA obligatorio para roles administrativos y de junta; principio de menor privilegio en APIs, RLS y agentes; dependencias escaneadas en CI; revisión de seguridad obligatoria en cambios P0/P1.

### X. Spec-driven y fábrica de agentes
Nada se codifica sin `spec.md`, `plan.md` y `tasks.md` en `specs/NNN-<slug>/`. Rama corta → PR → CI verde → squash merge; `main` protegido. Commits convencionales en español. Las decisiones irreversibles se registran como ADR en `docs/adr/`. Los agentes de código (Hermes, Claude Code, Codex) son ejecutores: la constitución, las specs y los gates deterministas deciden.

## Restricciones de plataforma y tecnología (v1, propuesta)

- **Web/PWA y API**: Next.js (App Router) + TypeScript; PWA instalable para residentes y panel administrativo.
- **Datos y auth**: PostgreSQL gestionado (Supabase) con RLS, Storage para documentos y fotos, Realtime solo para estados efímeros.
- **Móvil**: Flutter (iOS/Android) reutilizando la misma API; se construye cuando la PWA demuestre tracción.
- **Agentes IA**: orquestador propio en TypeScript + gateway de modelos compatible OpenAI (LiteLLM) con modelos de Huawei Cloud MaaS (DeepSeek-V3.2, GLM-5, Qwen3-VL) y fallback; RAG con pgvector; WhatsApp Cloud API.
- **Pagos**: proveedor local panameño (Yappy, ACH y tarjetas vía PSP autorizado). Stripe no opera en Panamá (verificado 2026-12-28); solo se contempla vía entidad estadounidense si el negocio lo aprueba (ADR).
- **Facturación electrónica**: integración con PAC autorizado por la DGI (SFEP).
- **Hosting**: Supabase Cloud + Vercel (o equivalente) con región EE. UU. Este; LLM en la región más cercana disponible.

Cualquier cambio de stack requiere ADR y enmienda de esta sección.

## Flujo de desarrollo y calidad

- Specs en `specs/` (spec → clarify → plan → tasks → implement → converge).
- Ramas: `feat/NNN-<slug>` para specs y features, `fix/<slug>`, `chore/<slug>`, `docs/<slug>`; `main` protegido, todo por PR.
- Gates obligatorios: lint + typecheck + tests unitarios + tests de integración/RLS + e2e de humo + auditoría de seguridad. Sin CI verde no hay merge.
- Riesgo: P0 (dinero, datos, auth, RLS, facturación), P1 (agentes, integraciones), P2 (UI, reportes), P3 (docs/tests). P0/P1 requieren revisión humana explícita.

## Gobernanza

Esta constitución prevalece sobre cualquier otra práctica. Las enmiendas requieren ADR, PR aprobado y plan de migración. Cualquier violación debe justificarse en la tabla «Complexity Tracking» del plan. Los tests y la CI son la última palabra.
