# ADR-0001 — Stack, pagos locales y gateway de IA para Noova PH

**Estado**: Aceptado · **Fecha**: 2026-12-28 · **Decisores**: fundador (ronda de grill, D3/D4/D6)

## Contexto

Noova PH arranca como Fase 0 (spec + research) para una administradora pequeña (5–50 PH) en Ciudad de Panamá. El documento de entrada pide una plataforma SaaS multi-tenant con app móvil, portal web, IA agéntica y pagos; asume Stripe, pero **Stripe no opera en Panamá** (página de disponibilidad global, verificado 2026-12-28). El equipo es pequeño y trabaja con agentes de código; los agentes de IA necesitan herramientas sobre el sistema de registro, con permisos y auditoría.

## Decisión

1. **Aplicación web/PWA y API**: Next.js (App Router) + TypeScript estricto, monolito modular por dominio, desplegado en Vercel. Sin app nativa en Fase 1; PWA instalable para residentes y panel admin.
2. **Datos, auth y almacenamiento**: Supabase Cloud (Postgres, Auth con MFA, RLS por `community_id`, Storage, pgvector, Realtime solo para estados efímeros). Migraciones SQL versionadas en `supabase/migrations`.
3. **Móvil**: Flutter en Fase 2, consumiendo la misma API; se decide después de validar la PWA.
4. **Pagos**: interfaz `PaymentProvider` propia con adaptadores para **Yappy Comercial** (riel nativo, 1 %), **tarjetas/ACH vía PSP local** (PagueloFácil o Tilopay como candidatos) y un `MockProvider` para desarrollo. La comisión se muestra en el checkout; la PH decide si la absorbe o la traslada (D3). Stripe solo se contemplaría con una entidad en EE. UU. y un ADR posterior.
5. **IA**: gateway **LiteLLM** compatible con OpenAI; Huawei Cloud MaaS como proveedor primario (DeepSeek-V3.2 para razonamiento/tools, GLM-5 para contexto largo, Qwen3-VL para visión/documentos) con fallback configurable; presupuesto de créditos por PH y registro de `ai_usage`.
6. **Facturación electrónica**: integración con un PAC autorizado por la DGI (SFEP) como módulo P2 con feature flag; el piloto puede operar con recibos internos.
7. **Hosting**: Vercel + Supabase Cloud (us-east-1) para Fase 1; los modelos viven en Huawei Cloud MaaS. Si se requiere residencia de datos en Panamá, se revisa con ADR.

## Consecuencias

**Positivas**
- Un solo despliegue y un solo lenguaje para UI, API, webhooks y agentes; velocidad de iteración alta.
- RLS en la base de datos da una barrera fuerte de aislamiento multi-tenant, verificable con tests.
- El gateway multi-proveedor evita dependencia de un modelo y permite controlar costo por PH.
- Yappy + ACH + tarjetas cubren los métodos que usan los residentes panameños; el `PaymentProvider` evita encierro.

**Negativas / riesgos**
- Vendor lock-in en Supabase/Vercel; mitigado con SQL estándar y capa de repositorios.
- Dependencia de APIs y sandbox de PSP locales (Yappy/ACH) con documentación variable → iniciar contrato en paralelo e interfaz mock.
- La latencia de Huawei Cloud MaaS desde Panamá debe medirse; fallback y timeout obligatorios.
- La PWA puede quedarse corta en experiencias nativas (biometría, push iOS); Flutter queda como plan de Fase 2.

## Alternativas consideradas

| Alternativa | Por qué se rechaza |
|---|---|
| Flutter Web + app | Peor SEO/PWA, más lento para el portal admin y para iterar el dominio en TS; se reserva Flutter para móvil en Fase 2 |
| Backend Python/FastAPI + frontend separado | Duplica despliegues y contratos; el equipo prioriza velocidad y un solo lenguaje |
| Stripe | No disponible para empresas en Panamá; obligaría a entidad en EE. UU. y complica la operación local |
| Postgres en Huawei Cloud IaaS | Más carga operativa (backups, auth, storage) para Fase 1; se reconsidera si hay requisito de residencia |
| Un modelo único (solo Huawei) | Riesgo de cuota/latencia; el gateway multi-proveedor cuesta poco y da resiliencia |

## Referencias

- `specs/001-noova-ph-foundation/research.md` §6 (Panamá), §7 (arquitectura)
- `specs/001-noova-ph-foundation/spec.md` (D1–D8)
- `specs/001-noova-ph-foundation/data-model.md`
- Stripe global availability: <https://stripe.com/global> (Panamá no listada al 2026-12-28)
- Yappy Comercial: <https://www.yappy.com.pa/comercial/home/>
- DGI SFEP/PAC: <https://dgi.mef.gob.pa/_7FacturaElectronica/fpreguntas>
