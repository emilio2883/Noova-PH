import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';

/**
 * Ejecuta supabase/seed.sql contra DATABASE_URL y verifica los saldos de ejemplo.
 * Uso: `DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres npm run db:seed`
 */
async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL es obligatorio para correr el seed (ver .env.example)');
  }
  const seedPath = resolve(process.cwd(), 'supabase/seed.sql');
  const sql = readFileSync(seedPath, 'utf8');

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query(sql);
    const { rows } = await client.query<{
      code: string;
      balance_cents: string;
    }>(
      `select u.code, coalesce(b.balance_cents, 0)::text as balance_cents
         from public.units u
         left join public.unit_balances b on b.unit_id = u.id
        where u.community_id = '10000000-0000-4000-8000-000000000010'
          and u.code in ('A-101', 'A-102')
        order by u.code`,
    );
    console.log('Seed aplicado. Saldos de demostración:');
    for (const row of rows) {
      console.log(`  ${row.code}: ${row.balance_cents} centavos`);
    }
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
