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
  'README.md',
  'AGENTS.md',
  'CONTRIBUTING.md',
  'docs/WORKFLOW.md',
  'docs/product-vision.md',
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

// La spec no puede conservar placeholders del template de spec-kit.
const spec = readFileSync(join(root, 'specs/001-noova-ph-foundation/spec.md'), 'utf8');
for (const placeholder of ['[FEATURE NAME]', '[Brief Title]', '[Describe this user journey']) {
  if (spec.includes(placeholder)) errors.push(`spec.md conserva placeholder: ${placeholder}`);
}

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
