// Auditoría estática de RLS — Noova PH.
// Recorre supabase/migrations/*.sql en orden y comprueba que:
//   1) toda tabla de dominio tenga RLS habilitada,
//   2) toda tabla con RLS tenga al menos una política (salvo tablas solo-service),
//   3) toda tabla de dominio lleve `community_id` (salvo tablas globales conocidas).
// Uso: `npm run check:rls` (también corre en CI).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const dir = join(root, 'supabase', 'migrations');

/** Tablas sin políticas RLS a propósito: solo las escribe/lee service_role. */
const SERVICE_ONLY = new Set([
  // psp_events: bitácora de webhooks firmados; el procesador usa service_role.
  'psp_events',
]);

/** Tablas globales (sin community_id): identidad raíz o catálogo de organización. */
const GLOBAL_TABLES = new Set(['organizations', 'communities', 'people']);

const files = readdirSync(dir)
  .filter((name) => name.endsWith('.sql'))
  .sort();

const tables = new Map(); // nombre -> { file, hasCommunityId }
const rlsEnabled = new Set();
const policyCount = new Map();

for (const file of files) {
  const sql = readFileSync(join(dir, file), 'utf8');
  let match;

  // Cuerpo de cada CREATE TABLE para inspeccionar columnas.
  const tableRe = /create table (?:if not exists )?public\.(\w+)\s*\(([\s\S]*?)\n\);/gi;
  while ((match = tableRe.exec(sql))) {
    const [, name, body] = match;
    if (!tables.has(name)) {
      tables.set(name, { file, hasCommunityId: /\bcommunity_id\b/.test(body) });
    }
  }

  const rlsRe = /alter table public\.(\w+) enable row level security/gi;
  while ((match = rlsRe.exec(sql))) rlsEnabled.add(match[1]);

  const policyRe = /create policy\s+\S+\s+on\s+public\.(\w+)/gi;
  while ((match = policyRe.exec(sql))) {
    policyCount.set(match[1], (policyCount.get(match[1]) ?? 0) + 1);
  }

  // Columnas añadidas con ALTER TABLE (p. ej. community_id en tablas extendidas).
  const alterRe = /alter table public\.(\w+)\s+add column if not exists community_id/gi;
  while ((match = alterRe.exec(sql))) {
    const entry = tables.get(match[1]);
    if (entry) entry.hasCommunityId = true;
  }
}

const errors = [];
for (const [name, info] of tables) {
  if (!rlsEnabled.has(name)) errors.push(`Tabla sin RLS: public.${name} (${info.file})`);
  const policies = policyCount.get(name) ?? 0;
  if (policies === 0 && !SERVICE_ONLY.has(name)) {
    errors.push(`Tabla con RLS sin políticas: public.${name} (${info.file})`);
  }
  if (!info.hasCommunityId && !GLOBAL_TABLES.has(name)) {
    errors.push(`Tabla de dominio sin community_id: public.${name} (${info.file})`);
  }
}

const withPolicies = [...tables.keys()].filter((name) => (policyCount.get(name) ?? 0) > 0).length;
console.log(`Tablas analizadas: ${tables.size}`);
console.log(`Con RLS habilitada: ${rlsEnabled.size}/${tables.size}`);
console.log(`Con al menos una política: ${withPolicies}/${tables.size} (solo-service permitidas: ${SERVICE_ONLY.size})`);
console.log(`Políticas definidas: ${[...policyCount.values()].reduce((sum, n) => sum + n, 0)}`);

if (errors.length) {
  console.error('\nBrechas de RLS:');
  for (const error of errors) console.error(` - ${error}`);
  process.exit(1);
}
console.log('\ncheck-rls: OK');
