# Changelog

Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y SemVer.

## [No publicado]

### Añadido — Fase 1 · Fundaciones (T001–T017)

- **App Next.js 16** (App Router) con TypeScript estricto, Tailwind CSS 4 y tokens de la marca Noova.
- **Dominio de dinero** (`src/lib/money.ts`): centavos enteros, parseo sin float, reparto por coeficientes con método del mayor residuo y formateo USD/PAB.
- **Libro mayor de doble entrada** en memoria (`src/modules/ledger/ledger.ts`) como especificación ejecutable: asientos inmutables, idempotencia, saldos derivados y reversión por contrapartida.
- **Idempotencia** (`src/lib/idempotency.ts`): claves normalizadas, deduplicación, conflicto en curso y TTL.
- **Auditoría append-only** (`src/modules/audit/audit.ts`) con mapeo al `audit_log`.
- **Migraciones Supabase**:
  - `0001_tenancy.sql` — organizaciones, PH, torres, unidades, personas, membresías, relaciones y invitaciones; constraints legales (mora ≤ 20 %, fondo ≥ 1 %, día de vencimiento 1–28).
  - `0002_rls.sql` — funciones `auth_community_ids`, `auth_has_role`, `auth_unit_ids`, `auth_person_ids_in_my_communities` y políticas RLS por `community_id`.
  - `0003_ledger.sql` — cuentas, transacciones y asientos con trigger de balance diferido, inmutabilidad, RPC `post_ledger_transaction` idempotente y vista `unit_balances` con `security_invoker`.
  - `0004_audit.sql` — `audit_log` inmutable, RLS para staff/junta y RPC `write_audit`.
  - `seed.sql` — PH Costa del Saber: 2 torres, 12 unidades (10.000 bps), 3 personas, 2 cargos y 1 pago con saldos verificables.
- **Auth base**: login, registro, recuperación, MFA TOTP y callback con `@supabase/ssr`; protección de rutas vía `src/proxy.ts`.
- **Tests**: 28 unitarios (cobertura 97 % líneas en los módulos del dominio), integración RLS + ledger + auditoría (Supabase local) y e2e smoke con Playwright.
- **CI**: 4 jobs (`spec + docs check`, `quality`, `integration`, `e2e smoke`) + `Security Audit` (npm audit + gitleaks).
- **Tooling**: ESLint 10 flat config, Prettier, Vitest 5, Playwright 1.66, scripts `db:*`, `seed-demo.ts`, `run-evals.ts`.

### Corregido

- `dependabot.yml`: se retiró el ecosistema npm hasta que exista `package.json` (evitaba PRs fallidos en `main`).
