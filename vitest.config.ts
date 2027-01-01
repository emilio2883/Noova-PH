import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const srcDir = fileURLToPath(new URL('./src', import.meta.url));

export default defineConfig({
  resolve: {
    alias: { '@': srcDir },
  },
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts', 'tests/contracts/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      reportsDirectory: './coverage',
      include: [
        'src/lib/money.ts',
        'src/lib/{money,idempotency}.ts',
        'src/lib/security/**/*.ts',
        'src/modules/ledger/**/*.ts',
        'src/modules/audit/**/*.ts',
        'src/modules/communities/**/*.ts',
        'src/modules/billing/**/*.ts',
        'src/modules/payments/**/*.ts',
        'src/modules/agents/**/*.ts',
        'src/modules/notifications/**/*.ts',
        'src/modules/saas/**/*.ts',
        'src/modules/ops/**/*.ts',
        'src/modules/fiscal/**/*.ts',
      ],
      thresholds: {
        lines: 85,
        functions: 85,
        branches: 80,
        statements: 85,
      },
    },
  },
});
