import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Runner de evals de agentes (Fase 4). En Fundaciones aún no hay set dorado:
 * el script valida el contrato y avisa, sin fallar el pipeline.
 */
function main() {
  const candidate = resolve(process.cwd(), 'tests/evals/golden.json');
  if (!existsSync(candidate)) {
    console.log('Evals: aún no existe tests/evals/golden.json (se define en la Fase 4 · Agentes).');
    return;
  }
  const golden = JSON.parse(readFileSync(candidate, 'utf8')) as { cases?: unknown[] };
  console.log(`Evals: ${golden.cases?.length ?? 0} casos encontrados en tests/evals/golden.json.`);
  console.log('El runner de ejecución contra LiteLLM se habilita en la Fase 4.');
}

main();
