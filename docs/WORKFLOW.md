# Flujo de trabajo (Git + entrega) — Noova PH

Modelo: **trunk-based** con ramas cortas, **PR + CI** como gate y **entrega por tag** cuando exista aplicación.

## Ramas

- `main` = tronco protegido, **siempre desplegable**. Todo entra por **PR** (sin push directo).
- `feat/NNN-<slug>` = feature con spec `NNN` (incluye las specs de spec-kit); `fix/<slug>` = corrección; `chore/<slug>` = infra/config; `docs/<slug>` = documentación.
- `hotfix/<slug>` = urgente de producción (sale del tag, vuelve a `main`, nuevo patch).
- Las ramas se borran al mergear; no dejar ramas merged acumuladas.

## Integración continua (CI)

Cada PR y push a `main` ejecuta el workflow **CI**:
- Fase 0 (hoy): `node scripts/check-docs.mjs` — valida que constitución, spec 001 y documentos obligatorios existan y tengan las secciones mínimas.
- Fase 1 (cuando exista app): `lint` + `typecheck` + tests unitarios + tests de RLS/aislamiento + e2e de humo + auditoría de seguridad.
- **Si el CI está rojo, no se mergea.** Esto protege los flujos críticos: dinero, aislamiento entre PH, pagos, agentes.

## Ambientes / canales (no son ramas)

1. **Preview**: cada PR obtiene una URL de preview (Vercel/Supabase branch) con datos de prueba.
2. **Staging**: `main` se despliega automáticamente a staging; datos sintéticos.
3. **Producción**: tag `vX.Y.Z` (SemVer) → promote a producción; migraciones aplicadas con plan de rollback.

## Cómo liberar

1. Todo en `main`, CI verde y smoke test en staging.
2. `git tag -a vX.Y.Z -m "Noova PH vX.Y.Z — resumen"` y `git push origin vX.Y.Z`.
3. El pipeline de release promueve la build, aplica migraciones y publica notas.
4. Hotfix: rama desde el tag, fix, PR a `main`, nuevo tag patch.

## Reglas

- PRs pequeños y frecuentes (menor riesgo).
- `main` protegido: PR + checks obligatorios + rama al día.
- SemVer en tags; changelog actualizado en `CHANGELOG.md`.
- Nunca publicar directo a producción sin pasar por staging.
- Si no está en un test y no corre en CI, no está protegido.

## Spec-driven (spec-kit)

- Directorio de trabajo de cada feature: `specs/NNN-<slug>/` con `spec.md`, `plan.md`, `tasks.md` (y `research.md`, `data-model.md`, `quickstart.md` cuando aporten).
- Flujo: constitución → specify → clarify (grill) → plan → tasks → implement → converge.
- El número de feature coincide con la rama (`001` ↔ `feat/001-...`).
- Las specs son la fuente de verdad del comportamiento; si el código y la spec difieren, se corrige el código o se enmienda la spec con un ADR.
