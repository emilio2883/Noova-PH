// Verificación mínima de la Fase 0 (docs/specs). Sin dependencias externas.
// Corre en CI y local: `node scripts/check-docs.mjs`
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const errors = [];
const checks = [];

function mustExist(rel) {
  const ok = existsSync(join(root, rel));
  checks.push(`${ok ? 'OK ' : 'FAIL'} ${rel}`);
  if (!ok) errors.push(`Falta ${rel}`);
  return ok;
}

function mustContain(rel, needles) {
  if (!existsSync(join(root, rel))) return;
  const text = readFileSync(join(root, rel), 'utf8');
  for (const needle of needles) {
    const ok = text.includes(needle);
    if (!ok) errors.push(`${rel} no contiene: ${needle}`);
  }
}

const required = [
  '.specify/memory/constitution.md',
  'specs/001-noova-ph-foundation/spec.md',
  'specs/001-noova-ph-foundation/research.md',
  'specs/001-noova-ph-foundation/plan.md',
  'specs/001-noova-ph-foundation/data-model.md',
  'specs/001-noova-ph-foundation/tasks.md',
  'specs/001-noova-ph-foundation/quickstart.md',
  'specs/001-noova-ph-foundation/contracts/http-api.md',
  'specs/001-noova-ph-foundation/contracts/webhooks-and-agents.md',
  'docs/adr/0001-stack-y-pagos.md',
  'README.md',
  'AGENTS.md',
  'CONTRIBUTING.md',
  'docs/WORKFLOW.md',
  'docs/product-vision.md',
  'docs/adr/0002-seguridad-de-borde.md',
  'docs/runbooks/onboarding-piloto.md',
  'docs/legal/checklist-legal-d8.md',
  'docs/demo/guion-demo.md',
  'docs/piloto/registro-metricas.md',
  'docs/security/p0-checklist.md',
  'specs/001-noova-ph-foundation/convergence.md',
];
required.forEach(mustExist);

mustContain('.specify/memory/constitution.md', [
  '## Principios fundamentales',
  'Aislamiento multi-tenant',
  'Dinero exacto',
  'Test-First',
  '## Gobernanza',
]);
mustContain('specs/001-noova-ph-foundation/spec.md', [
  '## User Scenarios & Testing',
  '## Requirements',
  '## Success Criteria',
  'FR-001',
  'SC-001',
]);
mustContain('specs/001-noova-ph-foundation/research.md', ['Ley 284', 'Stripe', 'REA']);

// La spec no puede conservar placeholders del template ni preguntas sin resolver.
const spec = readFileSync(join(root, 'specs/001-noova-ph-foundation/spec.md'), 'utf8');
for (const placeholder of ['[FEATURE NAME]', '[Brief Title]', '[Describe this user journey', 'NEEDS CLARIFICATION']) {
  if (spec.includes(placeholder)) errors.push(`spec.md conserva placeholder: ${placeholder}`);
}

// El plan debe declarar gates de constitución y estructura.
mustContain('specs/001-noova-ph-foundation/plan.md', ['## Constitution Check', '## Project Structure', '## Fases de implementación']);
mustContain('specs/001-noova-ph-foundation/tasks.md', ['## Phase 1', 'T001', 'T068']);
mustContain('specs/001-noova-ph-foundation/data-model.md', ['ledger_entries', 'community_id', 'RLS']);
mustContain('specs/001-noova-ph-foundation/convergence.md', ['FR-001', 'SC-012', 'Brechas abiertas']);
mustContain('docs/security/p0-checklist.md', ['Aislamiento multi-tenant', 'rate-limit', 'audit_log']);
mustContain('docs/runbooks/onboarding-piloto.md', ['CRON_SECRET', 'MFA', 'Verificación de salida']);

// La carpeta de la feature debe coincidir con la rama declarada en la spec.
const branchMatch = spec.match(/\*\*Feature Branch\*\*: `([^`]+)`/);
if (!branchMatch) {
  errors.push('spec.md no declara **Feature Branch**');
} else if (!branchMatch[1].endsWith('001-noova-ph-foundation')) {
  errors.push(`Feature Branch inesperada: ${branchMatch[1]}`);
}

// Cada spec debe tener su carpeta numerada.
const specsDir = join(root, 'specs');
if (existsSync(specsDir)) {
  for (const dir of readdirSync(specsDir, { withFileTypes: true }).filter((d) => d.isDirectory())) {
    if (!existsSync(join(specsDir, dir.name, 'spec.md'))) {
      errors.push(`specs/${dir.name} no tiene spec.md`);
    }
  }
}

console.log(checks.join('\n'));
console.log(`\n${checks.filter((c) => c.startsWith('OK')).length}/${checks.length} archivos OK`);
if (errors.length) {
  console.error('\nErrores:');
  for (const e of errors) console.error(` - ${e}`);
  process.exit(1);
}
console.log('\ncheck-docs: OK');
