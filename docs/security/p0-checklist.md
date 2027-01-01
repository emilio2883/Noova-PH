# Checklist P0/P1 de seguridad (T065)

Verificación de los invariantes de la constitución antes del piloto. Cada fila enlaza el gate
determinista (test, script o job de CI) que la protege.

## Aislamiento multi-tenant (Art. I)

- [x] Toda tabla de dominio tiene `community_id` — `npm run check:rls` (gate en `spec + docs check`).
- [x] Toda tabla con RLS tiene al menos una política (allowlist: `psp_events`, solo service role) — `npm run check:rls`.
- [x] RLS habilitada en las 47 tablas de las migraciones `0001`–`0010` — `npm run check:rls`.
- [x] Tests de aislamiento entre dos PH (API, RLS, ledger, agentes, RAG) — `tests/integration/rls.test.ts`, `us4-kpis.test.ts`, `us5-us6-agents.test.ts`, `us7-us10-ops.test.ts` (job `integration`).
- [x] RPCs `security definer` con `set search_path = ''`, guard de membresía/rol y `revoke execute … from public, anon`.

## Dinero exacto (Art. II)

- [x] Montos en `amount_cents BIGINT`; tasas en `*_bps`; prohibido float — revisión de tipos + constraints (`amount_cents >= 0`, `late_fee_bps <= 2000`, `reserve_rate_bps >= 100`).
- [x] Libro mayor de doble entrada con asientos balanceados; `post_ledger_transaction` idempotente por `(community_id, idempotency_key)`.
- [x] Webhooks idempotentes por clave y por `provider_ref` (`psp_events`), duplicado → `200 { duplicate: true }` — `tests/integration/us3*`.
- [x] Paridad de KPIs TS ↔ vista ↔ RPC — `tests/integration/us4-kpis.test.ts`.

## Agentes con aprobación y auditoría (Art. III)

- [x] Escrituras de dinero/comunicados exigen aprobación humana de un solo uso (`agent_actions`, TTL 15 min) — `tests/unit/agents-policy.test.ts`, integración US5/US6.
- [x] Toda acción de agente en `audit_log` con `agent_name`, `model`, `prompt_version`, `input`, `output`, `approval_id`, `result`, `cost` (FR-048).
- [x] `audit_log` append-only: sin políticas de UPDATE/DELETE para usuarios — `0004_audit.sql`.
- [x] Prompt injection y cruce de PH cubiertos — evals (`injection_refusal`), `search_knowledge_chunks` filtra por `community_id`.

## Autenticación y sesión (Art. IX)

- [x] MFA (TOTP) obligatorio para `admin`, `staff`, `board_member` — proxy + `/mfa`.
- [x] Invitaciones de un solo uso, hash SHA-256 en BD, expiración 7 días.
- [x] Sesión gestionada con `@supabase/ssr`; rutas protegidas en `src/proxy.ts` (`/admin`, `/mi-espacio`, `/mfa`, `/pagar`).

## Borde: cabeceras, CSP y rate-limit (T065)

- [x] Cabeceras de seguridad y CSP aplicadas a `/*` — `src/lib/security/headers.ts`, `next.config.ts`; tests `tests/unit/security.test.ts`.
- [x] Rate-limit por IP y bucket en `/api/*` (exentos webhooks y cron) — `src/lib/security/rate-limit.ts`, `src/proxy.ts`; tests unitarios.
- [x] ADR-0002 documenta la decisión y sus límites (store en memoria por instancia; CSP sin nonce).

## Secretos y dependencias

- [x] `gitleaks` y `npm audit --omit=dev` en `.github/workflows/security-audit.yml`.
- [x] `.env.example` sin valores reales; tokens solo en `~/.git-credentials` / secretos de CI.
- [x] Service role solo en servidor (`createServiceClient()`), nunca en cliente.

## Operación

- [x] Runbook de onboarding y rollback — `docs/runbooks/onboarding-piloto.md`.
- [x] Checklist legal D8 — `docs/legal/checklist-legal-d8.md`.
- [ ] Backup/PITR probado en el proyecto Supabase de producción (acción de despliegue, no de código).
