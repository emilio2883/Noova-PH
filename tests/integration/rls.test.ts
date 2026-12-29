import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Tests de integración contra Supabase local (RLS + libro mayor + auditoría).
 * Se ejecutan con RUN_INTEGRATION=1 y las llaves de `supabase status`.
 * En CI corren en el job `integration`; en local: `npm run db:start && npm run db:reset && npm run test:integration`.
 */

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey =
  process.env.SUPABASE_ANON_KEY ??
  process.env.SUPABASE_PUBLISHABLE_KEY ??
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY;

const enabled =
  process.env.RUN_INTEGRATION === '1' && Boolean(url && anonKey && serviceKey);

const describeIf = enabled ? describe : describe.skip;

const PASSWORD = 'NoovaPH-test-2026!';
const emails = {
  adminA: 'admin-a@test.noova.local',
  boardA: 'board-a@test.noova.local',
  ownerA: 'owner-a@test.noova.local',
  ownerB: 'owner-b@test.noova.local',
};

type Seeded = {
  communityA: string;
  communityB: string;
  towerA: string;
  towerB: string;
  unitA1: string;
  unitA2: string;
  unitB1: string;
  accountCashA: string;
  accountIncomeA: string;
  accountBankA: string;
  personA: string;
};

describeIf('RLS, libro mayor y auditoría (Supabase local)', () => {
  let admin: SupabaseClient;
  let anon: SupabaseClient;
  const clients: Record<string, SupabaseClient> = {};
  const seeded = {} as Seeded;

  async function createUser(email: string): Promise<string> {
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: PASSWORD,
      email_confirm: true,
    });
    if (error || !data.user) throw new Error(`No se pudo crear ${email}: ${error?.message}`);
    return data.user.id;
  }

  async function signIn(email: string): Promise<SupabaseClient> {
    const client = createClient(url as string, anonKey as string, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error } = await client.auth.signInWithPassword({ email, password: PASSWORD });
    if (error) throw new Error(`Login falló para ${email}: ${error.message}`);
    return client;
  }

  async function insertOne<T>(
    table: string,
    values: Record<string, unknown>,
    columns = 'id',
  ): Promise<T> {
    const result = await admin.from(table).insert(values).select(columns).single();
    if (result.error) throw new Error(`insert ${table}: ${result.error.message}`);
    return result.data as T;
  }

  beforeAll(async () => {
    admin = createClient(url as string, serviceKey as string, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    anon = createClient(url as string, anonKey as string, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const [authAdminA, authBoardA, authOwnerA, authOwnerB] = await Promise.all([
      createUser(emails.adminA),
      createUser(emails.boardA),
      createUser(emails.ownerA),
      createUser(emails.ownerB),
    ]);

    const org = await insertOne<{ id: string }>('organizations', { name: 'Organización Test' });
    const communityA = await insertOne<{ id: string }>('communities', {
      org_id: org.id,
      name: 'PH Test A',
      status: 'active',
    });
    const communityB = await insertOne<{ id: string }>('communities', {
      org_id: org.id,
      name: 'PH Test B',
      status: 'active',
    });
    const towerA = await insertOne<{ id: string }>('towers', {
      community_id: communityA.id,
      name: 'Torre A',
    });
    const towerB = await insertOne<{ id: string }>('towers', { community_id: communityB.id, name: 'Torre B' });

    const unitA1 = await insertOne<{ id: string }>('units', {
      community_id: communityA.id,
      tower_id: towerA.id,
      code: 'A-101',
      coefficient_bps: 5000,
    });
    const unitA2 = await insertOne<{ id: string }>('units', {
      community_id: communityA.id,
      tower_id: towerA.id,
      code: 'A-102',
      coefficient_bps: 5000,
    });
    const unitB1 = await insertOne<{ id: string }>('units', {
      community_id: communityB.id,
      tower_id: towerB.id,
      code: 'B-101',
      coefficient_bps: 10000,
    });

    const personAdminA = await insertOne<{ id: string }>('people', {
      auth_user_id: authAdminA,
      full_name: 'Admin A',
      email: emails.adminA,
    });
    const personBoardA = await insertOne<{ id: string }>('people', {
      auth_user_id: authBoardA,
      full_name: 'Junta A',
      email: emails.boardA,
    });
    const personOwnerA = await insertOne<{ id: string }>('people', {
      auth_user_id: authOwnerA,
      full_name: 'Owner A',
      email: emails.ownerA,
    });
    const personOwnerB = await insertOne<{ id: string }>('people', {
      auth_user_id: authOwnerB,
      full_name: 'Owner B',
      email: emails.ownerB,
    });

    const memberships = await admin.from('memberships').insert([
      { community_id: communityA.id, person_id: personAdminA.id, role: 'admin', status: 'active' },
      { community_id: communityA.id, person_id: personBoardA.id, role: 'board_member', status: 'active' },
      { community_id: communityA.id, person_id: personOwnerA.id, role: 'owner', status: 'active' },
      { community_id: communityB.id, person_id: personOwnerB.id, role: 'owner', status: 'active' },
    ]);
    if (memberships.error) throw new Error(memberships.error.message);

    const relations = await admin.from('unit_relations').insert([
      { community_id: communityA.id, unit_id: unitA1.id, person_id: personOwnerA.id, kind: 'owner' },
      { community_id: communityB.id, unit_id: unitB1.id, person_id: personOwnerB.id, kind: 'owner' },
    ]);
    if (relations.error) throw new Error(relations.error.message);

    const accounts = await admin
      .from('ledger_accounts')
      .insert([
        { community_id: communityA.id, code: '1100', name: 'Cartera', type: 'asset' },
        { community_id: communityA.id, code: '4000', name: 'Cuotas', type: 'income' },
        { community_id: communityA.id, code: '1010', name: 'Banco', type: 'asset' },
        { community_id: communityB.id, code: '1100', name: 'Cartera', type: 'asset' },
        { community_id: communityB.id, code: '4000', name: 'Cuotas', type: 'income' },
      ])
      .select('id, community_id, code');
    if (accounts.error) throw new Error(accounts.error.message);
    const findAccount = (communityId: string, code: string) =>
      accounts.data?.find((row) => row.community_id === communityId && row.code === code)?.id ?? '';

    Object.assign(seeded, {
      communityA: communityA.id,
      communityB: communityB.id,
      towerA: towerA.id,
      towerB: towerB.id,
      unitA1: unitA1.id,
      unitA2: unitA2.id,
      unitB1: unitB1.id,
      accountCashA: findAccount(communityA.id, '1100'),
      accountIncomeA: findAccount(communityA.id, '4000'),
      accountBankA: findAccount(communityA.id, '1010'),
      personA: personAdminA.id,
    });

    clients.adminA = await signIn(emails.adminA);
    clients.boardA = await signIn(emails.boardA);
    clients.ownerA = await signIn(emails.ownerA);
    clients.ownerB = await signIn(emails.ownerB);
  });

  afterAll(() => {
    // Los datos de prueba viven en la base local efímera del job; no se borran
    // porque el libro mayor y la auditoría son inmutables por diseño.
  });

  it('un propietario solo ve su unidad y su comunidad; nunca cruza a otra PH', async () => {
    const ownerA = clients.ownerA as SupabaseClient;
    const units = await ownerA.from('units').select('id, code');
    expect(units.error).toBeNull();
    expect(units.data?.map((u) => u.code)).toEqual(['A-101']);

    const crossUnit = await ownerA.from('units').select('id').eq('id', seeded.unitB1);
    expect(crossUnit.data).toEqual([]);

    const communities = await ownerA.from('communities').select('id, name');
    expect(communities.data?.map((c) => c.id)).toEqual([seeded.communityA]);

    const updateCross = await ownerA
      .from('units')
      .update({ area_m2: 1 })
      .eq('id', seeded.unitB1)
      .select('id');
    expect(updateCross.data ?? []).toEqual([]);

    const insertCross = await ownerA
      .from('units')
      .insert({ community_id: seeded.communityB, code: 'HACK', coefficient_bps: 100 });
    expect(insertCross.error).not.toBeNull();
  });

  it('la junta directiva lee todas las unidades de su PH pero no puede escribir', async () => {
    const boardA = clients.boardA as SupabaseClient;
    const units = await boardA.from('units').select('id');
    expect(units.data).toHaveLength(2);

    const insert = await boardA
      .from('units')
      .insert({ community_id: seeded.communityA, code: 'A-103', coefficient_bps: 1 });
    expect(insert.error).not.toBeNull();
  });

  it('un admin escribe en su PH y no en la otra', async () => {
    const adminA = clients.adminA as SupabaseClient;
    const own = await adminA
      .from('units')
      .insert({ community_id: seeded.communityA, tower_id: seeded.towerA, code: 'A-103', coefficient_bps: 1 })
      .select('id');
    expect(own.error).toBeNull();

    const cross = await adminA
      .from('units')
      .insert({ community_id: seeded.communityB, tower_id: seeded.towerB, code: 'B-999', coefficient_bps: 1 });
    expect(cross.error).not.toBeNull();
  });

  it('un usuario anónimo no ve datos de ninguna PH', async () => {
    const units = await anon.from('units').select('id');
    expect(units.data ?? []).toEqual([]);
    const communities = await anon.from('communities').select('id');
    expect(communities.data ?? []).toEqual([]);
  });

  it('el libro mayor es idempotente, balanceado y solo lo escribe staff', async () => {
    const chargeEntries = [
      { account_id: seeded.accountCashA, unit_id: seeded.unitA1, debit_cents: 18500, credit_cents: 0 },
      { account_id: seeded.accountIncomeA, debit_cents: 0, credit_cents: 18500 },
    ];

    const rpcArgs = {
      p_community_id: seeded.communityA,
      p_kind: 'charge',
      p_idempotency_key: 'test:charge:A-101',
      p_entries: chargeEntries,
      p_metadata: { source: 'integration-test' },
    };

    const asOwner = await (clients.ownerA as SupabaseClient).rpc('post_ledger_transaction', {
      ...rpcArgs,
      p_idempotency_key: 'test:charge:owner-attempt',
    });
    expect(asOwner.error).not.toBeNull();

    const asAdmin = await (clients.adminA as SupabaseClient).rpc('post_ledger_transaction', rpcArgs);
    expect(asAdmin.error).toBeNull();
    const firstId = asAdmin.data as string;
    expect(firstId).toBeTruthy();

    const replay = await admin.rpc('post_ledger_transaction', rpcArgs);
    expect(replay.error).toBeNull();
    expect(replay.data).toBe(firstId);

    const unbalanced = await admin.rpc('post_ledger_transaction', {
      ...rpcArgs,
      p_idempotency_key: 'test:unbalanced',
      p_entries: [
        { account_id: seeded.accountCashA, unit_id: seeded.unitA1, debit_cents: 100, credit_cents: 0 },
        { account_id: seeded.accountIncomeA, debit_cents: 0, credit_cents: 99 },
      ],
    });
    expect(unbalanced.error).not.toBeNull();

    // Pago de 100.00: banco contra cartera de la unidad A-101
    const payment = await admin.rpc('post_ledger_transaction', {
      p_community_id: seeded.communityA,
      p_kind: 'payment',
      p_idempotency_key: 'test:payment:A-101',
      p_entries: [
        { account_id: seeded.accountBankA, debit_cents: 10000, credit_cents: 0 },
        { account_id: seeded.accountCashA, unit_id: seeded.unitA1, debit_cents: 0, credit_cents: 10000 },
      ],
    });
    expect(payment.error).toBeNull();

    const balances = await (clients.ownerA as SupabaseClient)
      .from('unit_balances')
      .select('unit_id, balance_cents');
    expect(balances.error).toBeNull();
    expect(balances.data).toEqual([{ unit_id: seeded.unitA1, balance_cents: 8500 }]);

    const otherOwner = await (clients.ownerB as SupabaseClient)
      .from('unit_balances')
      .select('unit_id, balance_cents');
    expect(otherOwner.data ?? []).toEqual([]);

    const adminBalances = await (clients.adminA as SupabaseClient)
      .from('unit_balances')
      .select('unit_id, balance_cents')
      .order('unit_id');
    expect(adminBalances.data).toEqual([{ unit_id: seeded.unitA1, balance_cents: 8500 }]);

    const tamper = await admin
      .from('ledger_entries')
      .update({ debit_cents: 1 })
      .eq('transaction_id', firstId);
    expect(tamper.error).not.toBeNull();
  });

  it('la auditoría es append-only y solo la lee staff o junta', async () => {
    const written = await admin.rpc('write_audit', {
      p_event: {
        community_id: seeded.communityA,
        actor_type: 'system',
        actor_id: 'integration-test',
        action: 'test.audit_appended',
        entity_type: 'test',
        entity_id: '1',
        metadata: { foo: 'bar' },
      },
    });
    expect(written.error).toBeNull();
    expect(written.data).toBeTruthy();

    const asOwner = await (clients.ownerA as SupabaseClient)
      .from('audit_log')
      .select('id')
      .eq('community_id', seeded.communityA);
    expect(asOwner.data ?? []).toEqual([]);

    const asBoard = await (clients.boardA as SupabaseClient)
      .from('audit_log')
      .select('id, action')
      .eq('community_id', seeded.communityA);
    expect(asBoard.error).toBeNull();
    expect(asBoard.data?.some((row) => row.action === 'test.audit_appended')).toBe(true);

    const tamper = await admin
      .from('audit_log')
      .update({ action: 'hacked' })
      .eq('community_id', seeded.communityA);
    expect(tamper.error).not.toBeNull();
  });
});
