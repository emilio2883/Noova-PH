## Resumen

<!-- Qué cambia y por qué. Enlaza la spec o issue si existe. -->

## Riesgo

- [ ] P0/P1 (dinero, libro mayor, datos, auth, RLS, facturación, agentes) — revisión humana obligatoria
- [ ] P2 (UI, reportes)
- [ ] P3 (docs, tests)

## Validación

- [ ] `node scripts/check-docs.mjs` (o el gate de la fase vigente) verde
- [ ] Tests nuevos/actualizados y evidencia de la corrida
- [ ] Si toca datos: prueba de aislamiento entre dos PH
- [ ] Si toca dinero: prueba de conciliación contra el libro mayor
- [ ] Si toca agentes: auditoría de la acción y aprobación humana verificadas
- [ ] Sin secretos, `.env` ni datos personales en el diff

## Spec / issue

<!-- Ruta: specs/<nnn>-<slug>/spec.md o enlace -->

## Notas de release

<!-- Texto breve para el changelog; indicar si NO debe publicarse aún. -->
