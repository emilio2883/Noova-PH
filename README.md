# Noova PH

**El sistema operativo para comunidades residenciales.** Plataforma SaaS multi-tenant para administrar propiedad horizontal (PH) en Panamá y Latinoamérica: administración, hub de pagos, facturación, comunidad, seguridad, marketplace y agentes de IA que ejecutan trabajo real. Forma parte de **Noova Group**.

> **Estado**: Fase 0 — constitución, spec 001 aprobada tras la ronda de grill, plan técnico, modelo de datos, contratos y tasks. Aún no hay código de aplicación. Todo vive en `specs/001-noova-ph-foundation/` y la investigación de mercado en `research.md`.

## Qué resuelve

- **Administrar**: torres, unidades, propietarios, inquilinos, coeficientes, reglamentos, presupuestos, proveedores.
- **Cobrar**: cuotas ordinarias/extraordinarias, fondo para imprevistos, mora legal (≤ 20 %), pagos en línea, conciliación y estado de cuenta.
- **Atender**: asistente 24/7 por WhatsApp y PWA para residentes; copiloto para administradores que carga gastos, consulta mora y redacta comunicados con aprobación humana.
- **Transparentar**: panel para administrador y junta directiva, trazable al libro mayor; auditoría de cada acción de humanos y agentes.
- **Crecer** (fases posteriores): PQRS, reservas, comunicados, facturación electrónica DGI, seguridad/visitantes, alquileres, marketplace, comercio local y fidelización.

## Stack de referencia (propuesta v1 — ADR pendiente)

Next.js + TypeScript · Supabase (Postgres, Auth, RLS, Storage, pgvector) · PWA · Flutter (móvil, fase 2) · LiteLLM + Huawei Cloud MaaS (DeepSeek-V3.2, GLM-5, Qwen3-VL) · WhatsApp Cloud API · PSP local (Yappy/ACH/tarjetas) · PAC para facturación electrónica DGI.

> Stripe **no** opera en Panamá (verificado 2026-12-28). Ver `specs/001-noova-ph-foundation/research.md` §6.

## Estructura del repositorio

```text
.specify/                       # tooling spec-kit (no editar a mano)
  memory/constitution.md        # constitución de Noova PH (fuente de verdad)
specs/001-noova-ph-foundation/
  spec.md                       # qué y por qué (historias, FR, criterios de éxito)
  research.md                   # benchmark competitivo y contexto Panamá
  evidence/rea/                 # evidencia de inspección REA (Munily)
docs/
  product-vision.md             # visión de 12 módulos y 3 fases (documento de entrada)
  WORKFLOW.md                   # flujo trunk-based, gates y canales
  adr/                          # decisiones de arquitectura
  design/                       # artefactos de diseño (HTML)
  inputs/                       # documento de entrada original
assets/brand/                   # logo
.github/                        # CI, PR template, dependabot
AGENTS.md                       # contrato de contexto para agentes de código
CONTRIBUTING.md                 # ramas, commits, PR, riesgo y gates
```

## Cómo se trabaja

1. Leer `AGENTS.md`, `CONTRIBUTING.md` y `.specify/memory/constitution.md`.
2. Para cambios no triviales: `specs/NNN-<slug>/spec.md` → `plan.md` → `tasks.md`.
3. Rama corta (`feat/NNN-<slug>`, `fix/<slug>`, `chore/<slug>`, `docs/<slug>`) → PR → CI verde → squash merge. `main` protegido.
4. TDD obligatorio en reglas de negocio; `P0/P1` (dinero, datos, auth, RLS, agentes) requieren revisión humana.

## Comandos

```bash
# spec-kit (instalado: specify 1.4.2)
specify check
specify integration status

# verificación de documentos (la que corre CI hoy)
node scripts/check-docs.mjs
```

Cuando exista la app: `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:e2e`.

## Documentos clave

- [Constitución](.specify/memory/constitution.md)
- [Spec 001 — Núcleo operativo, hub de pagos y copiloto agéntico](specs/001-noova-ph-foundation/spec.md)
- [Plan técnico](specs/001-noova-ph-foundation/plan.md)
- [Modelo de datos](specs/001-noova-ph-foundation/data-model.md)
- [Contratos HTTP](specs/001-noova-ph-foundation/contracts/http-api.md) y [webhooks/agentes](specs/001-noova-ph-foundation/contracts/webhooks-and-agents.md)
- [Tasks](specs/001-noova-ph-foundation/tasks.md) · [Quickstart](specs/001-noova-ph-foundation/quickstart.md)
- [Research — benchmark competitivo y contexto Panamá](specs/001-noova-ph-foundation/research.md)
- [ADR-0001 — Stack, pagos locales y gateway de IA](docs/adr/0001-stack-y-pagos.md)
- [Benchmark, agentes y blueprint visual (HTML)](docs/design/noova-ph-estrategia-v1.html)
- [Prototipo interactivo: panel admin, PWA y WhatsApp (HTML)](docs/design/noova-ph-prototype-v1.html)
- [Visión de producto (12 módulos)](docs/product-vision.md)
- [Flujo de trabajo](docs/WORKFLOW.md)
- [Contributing](CONTRIBUTING.md)

## Marca

Noova navy: fondo `#071C2C` · superficie `#0E2A40` · primario cyan `#35C7EE` · mint `#3DDC97` · coral `#FF6B6B` · warning `#F6C453`. Logo en `assets/brand/noova-logo.jpeg`.
