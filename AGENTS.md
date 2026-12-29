# AGENTS.md — Noova PH (contexto para la fábrica de agentes)

> Este archivo lo leen TODOS los perfiles de la fábrica al entrar al repo. Es el contrato de contexto del proyecto. Mantenerlo corto y actualizado.

## Proyecto

Noova PH — plataforma SaaS **multi-tenant** de administración de propiedad horizontal (PH) para Panamá y LATAM. Es la unidad Noova PH dentro de Noova Group.
- Repo: `github.com/emilio2883/Noova-PH` (rama `main` protegida, todo por PR)
- Estado actual: **Fase 0 (spec + research)**. No existe app todavía; el stack de abajo es propuesta sujeta a ADR.
- Stack de referencia: Next.js (App Router) + TypeScript · Supabase (Postgres, Auth, RLS, Storage, pgvector) · PWA · Flutter (móvil, fase 2) · LiteLLM → Huawei Cloud MaaS (DeepSeek-V3.2, GLM-5, Qwen3-VL) · WhatsApp Cloud API · PSP local (Yappy/ACH/tarjetas) · PAC DGI.
- Dominio: `organizations → communities (PH) → towers/units → people/roles`; libro mayor de doble entrada; cargos, pagos, conciliación, presupuesto/fondos, PQRS, reservas, comunicados, facturación fiscal, puntos/marketplace (P3).

## Invariantes NO negociables (constitución)

- **Art. I — Aislamiento multi-tenant:** todo dato de dominio lleva `community_id`; RLS en la base de datos; los agentes nunca cruzan PH. Un test de aislamiento es gate en cada PR de datos/agentes.
- **Art. II — Dinero exacto:** montos en centavos enteros (`amount_cents BIGINT`) y aritmética decimal; **nunca `float`**. Todo movimiento genera asiento inmutable en el libro mayor; saldos siempre concilian. Webhooks idempotentes.
- **Art. III — Agentes con aprobación:** el agente lee y propone; escrituras de dinero/estado/documentos fiscales/comunicados masivos requieren aprobación humana según política. Todo va a `audit_log` append-only (agente, modelo, prompt, input, output, aprobación, costo).
- **Art. IV — Cumplimiento Panamá:** Ley 284 de 2022 (recargo ≤ 20 %, Fondo para Imprevistos ≥ 1 % anual, asambleas/quórum, convocatorias), Ley 81 de 2019 (datos personales), SFEP/DGI con PAC. Citas normativas, no inventar.
- **Art. X — Spec-driven:** nada se codifica sin `spec.md` + `plan.md` + `tasks.md` en `specs/<nnn>-<slug>/`.

## Tema (navy Noova)

bg `#071C2C` · surface `#0E2A40` · primary cyan `#35C7EE` · mint `#3DDC97` · coral `#FF6B6B` · warn `#F6C453`. Tipografía de producto: sans precisa + números tabulares; reportes: serif editorial con moderación.

## Cómo trabajamos (fábrica spec-driven)

1. Nada se codifica sin spec + plan + tasks en `specs/`.
2. TDD obligatorio: test que falla → implementación mínima → verde → commit.
3. Revisión en dos fases: **spec-compliance primero**, **calidad después**.
4. Un solo agente por conjunto de archivos; contexto fresco por tarea.
5. Los agentes proponen; los **gates deterministas** (tests, lint, typecheck, RLS, SAST, CI) deciden.
6. Los cambios P0/P1 (dinero, datos, auth, RLS, facturación, agentes) requieren aprobación humana explícita.
7. Al cerrar un cambio: actualizar CHANGELOG si aplica, dejar lección en skill/ADR si fue no trivial.

## Comandos de verificación

```bash
# hoy (docs/specs)
node scripts/check-docs.mjs

# cuando exista la app (obligatorio en CI)
npm run lint
npm run typecheck
npm test
npm run test:e2e
```

## Protocolo de sincronización con GitHub

- Rama por feature (`feat/NNN-<slug>` de spec-kit; `fix/`, `chore/`, `docs/` para el resto) → PR → review → squash merge a `main`.
- Commits convencionales en español (`feat(scope):`, `fix(scope):`, `docs(scope):`, `test(scope):`, `chore(scope):`).
- El orquestador documenta decisiones como ADR en `docs/adr/` y actualiza la spec si cambia el comportamiento.
- Nunca push directo a `main`; nunca commitear secretos, `.env`, builds ni evidencia con datos personales.

## Reglas operativas de la FÁBRICA

- **Worktree por tarea**: `--workspace worktree --project noova-ph` (nunca `dir` compartido ni `scratch`). Ramas `wt/<id>`; el bot integra a `factory/run-<id>` y abre PR.
- **≤3 tareas por cambio**: T1 spec+plan · T2 impl TDD · T3 review+converge+commit. Encadenar con `--parent`.
- **Risk tiers**: prefijar el título con `[P0]/[P1]/[P2]/[P3]`. P0/P1 → humano aprueba y mergea; P2/P3 → auto PR y auto-merge tras CI + review IA.
- **Modelos**: default `deepseek-v4.1-flash-1017`; para P0/P1 de arquitectura/seguridad, override `--model glm-5.2 --provider huawei-maas`.
- **Costo**: medir tokens/latencia/$ por tarea.
- **Retro**: al cerrar un cambio, destilar 1–2 lecciones y codificarlas como skill.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
