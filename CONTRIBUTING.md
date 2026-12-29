# Contributing — Noova PH

Guía corta y obligatoria para cualquier sesión, persona o agente que trabaje en este repositorio. Si algo contradice `AGENTS.md` o la constitución (`.specify/memory/constitution.md`), manda la constitución.

## 1. Antes de tocar código o specs

- Leer `AGENTS.md`, este archivo, `docs/WORKFLOW.md` y la constitución.
- Revisar `git status` y `git log -5`; no pisar cambios locales de otra sesión.
- Para cambios no triviales, crear o actualizar `specs/<nnn>-<slug>/` con `spec.md`, `plan.md` y `tasks.md`.
- Mantener el scope pequeño: una rama = un cambio coherente.

## 2. Ramas

| Tipo | Formato | Ejemplo |
|---|---|---|
| Feature / spec | `feat/<nnn>-<slug>` | `feat/001-noova-ph-foundation` |
| Fix | `fix/<slug>` | `fix/webhook-idempotencia` |
| Mantenimiento | `chore/<slug>` | `chore/ci-docs` |
| Documentación | `docs/<slug>` | `docs/benchmark` |

- Siempre desde `main` actualizado.
- Minúsculas, kebab-case, sin espacios ni nombres genéricos (`cambios`, `test`, `tmp`).
- La rama se elimina al mergear; no dejar ramas merged en GitHub.
- `main` está protegido: no push directo, aunque seas admin.
- Nota: los scripts de spec-kit generan ramas `NNN-<slug>` y `specs/NNN-<slug>/`; en este repo la convención es `feat/NNN-<slug>` con el directorio `specs/NNN-<slug>/` (el número y el slug deben coincidir).

## 3. Commits

Formato **Conventional Commits** en español:

```text
feat(scope): resumen en imperativo
fix(scope): resumen
chore(scope): resumen
test(scope): resumen
docs(scope): resumen
```

- Un commit = un cambio coherente; no mezclar features con reformateos masivos.
- No commitear `.env`, credenciales, `node_modules/`, builds, evidencia con datos personales ni archivos temporales.

## 4. Pull Request

- Título con el mismo formato que el commit principal: `feat(scope): ...`.
- Cuerpo obligatorio: **Resumen**, **Riesgo**, **Validación**, **Spec/issue** y **Notas de release** (el template ya los incluye).
- Checks obligatorios:
  - `node scripts/check-docs.mjs` (hoy).
  - Cuando exista app: lint + typecheck + tests unitarios + RLS/integración + e2e de humo + auditoría de seguridad.
- Rama al día con `main`; **squash merge** únicamente. La rama se borra automáticamente.
- No mergear con CI rojo ni con conversaciones pendientes.

## 5. Riesgo y revisiones

- **P0**: dinero, libro mayor, datos personales, auth, RLS, facturación fiscal, migraciones destructivas. Revisión humana obligatoria y prueba de conciliación/aislamiento.
- **P1**: agentes, integraciones externas (PSP, WhatsApp, PAC), cambios de permisos. Revisión humana obligatoria; contract tests.
- **P2**: UI, reportes, pantallas no críticas. Revisión IA + CI.
- **P3**: docs, tests, refactors internos. Revisión IA + CI.

Prefijar el título del PR con `[P0]`…`[P3]`.

## 6. Reglas de producto y datos

- Montos: `amount_cents BIGINT` + aritmética decimal; **nunca `float`**.
- Todo registro de dominio lleva `community_id`; RLS y tests de aislamiento.
- Agentes: herramientas tipadas, permisos por rol/PH, aprobación humana en escrituras sensibles, `audit_log` append-only, salidas validadas con Zod.
- Textos de UI en español panameño por defecto y claves i18n ES/EN; sin literales duplicados.
- Reglas legales con fuente normativa (Ley 284 de 2022, Ley 81 de 2019, SFEP/DGI) y fecha de vigencia.

## 7. Definición de «terminado»

- [ ] Spec/plan/tasks actualizados si cambia el comportamiento.
- [ ] Tests nuevos (o actualizados) y verdes; evidencia de la corrida en el PR.
- [ ] CI verde; sin secretos ni datos personales en el diff.
- [ ] Documentación y CHANGELOG actualizados si aplica.
- [ ] Para cambios de arquitectura: ADR en `docs/adr/`.

## 8. Qué hacer si una sesión no sigue estas reglas

No adaptar el repo a la sesión: corregir la sesión. Abrir un PR de higiene, actualizar la skill correspondiente y dejar constancia en el PR. Las reglas compartidas son las de este repositorio, no las de una conversación.
