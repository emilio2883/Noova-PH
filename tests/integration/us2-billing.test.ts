import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadUnitStatement } from '@/lib/api/statement-data';
import {
  allocateManualCharge,
  allocateOrdinary,
  allocationTotals,
} from '@/modules/billing/billing';
import { computeLateFeeCents } from '@/modules/billing/late-fees';
import {
  createInvitationToken,
  hashInvitationToken,
  invitationExpiresAt,
} from '@/modules/communities/members';

/**
 * Integración US2 contra Supabase local: facturación idempotente, Fondo para
 * Imprevistos, recargos con tope, cargos manuales, presupuesto, estado de cuenta
 * y aislamiento RLS por unidad.
 */

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey =
  process.env.SUPABASE_ANON_KEY ??
  process.env.SUPABASE_PUBLISHABLE_KEY ??
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY;

const enabled = process.env.RUN_INTEGRATION === '1' && Boolean(url && anonKey && serviceKey);
const describeIf = enabled ? describe : describe.skip;

const PASSWORD = 'NoovaPH-us2-2026!';
const suffix = Date.now().toString(36);
const emails = {
  admin: `us2-admin-${suffix}@test.noova.local`,
  owner: `us2-owner-${suffix}@test.noova.local`,
  outsider: `us2-outsider-${suffix}@test.noova.local`,
};

const UNIT_COEFFICIENTS = [
  { code: 'A-101', bps: 3_000 },
  { code: 'A-102', bps: 2_000 },
  { code: 'B-101', bps: 4_000 },
  { code: 'B-102', bps: 1_000 },
];

describeIf('US2 — facturación, mora, presupuesto y estado de cuenta (Supabase local)', () => {
  let admin: SupabaseClient;
  let adminClient: SupabaseClient;
  let ownerClient: SupabaseClient;
  let unitClient: SupabaseClient;
  let adminUserId = '';
  let adminPersonId = '';
  let communityId = '';
  const unitIds: Record<string, string> = {};
  let periodJanId = '';
  let periodFebId = '';
  const periodJan = '2025-01';
  const periodFeb = '2025-02';

  async function createUser(email: string): Promise<string> {
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: 'Usuario US2' },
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

  function billingUnits() {
    return UNIT_COEFFICIENTS.map((unit) => ({
      id: unitIds[unit.code] as string,
      code: unit.code,
      coefficientBps: unit.bps,
    }));
  }

  async function issuePeriod(rpc: SupabaseClient, periodId: string, totalCents: number, reserveBps: number) {
    const allocations = allocateOrdinary(totalCents, billingUnits(), reserveBps);
    const totals = allocationTotals(allocations);
    const result = await rpc.rpc('issue_billing_period', {
      p_community_id: communityId,
      p_period_id: periodId,
      p_ordinary_total_cents: totals.ordinaryTotalCents,
      p_reserve_total_cents: totals.reserveTotalCents,
      p_lines: allocations.map((line) => ({
        unit_id: line.unitId,
        ordinary_cents: line.ordinaryCents,
        reserve_cents: line.reserveCents,
      })),
      p_idempotency_key: `test:${periodId}:${Date.now()}`,
    });
    return { result, totals };
  }

  beforeAll(async () => {
    admin = createClient(url as string, serviceKey as string, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    adminUserId = await createUser(emails.admin);
    await createUser(emails.owner);
    await createUser(emails.outsider);
    adminClient = await signIn(emails.admin);
    ownerClient = await signIn(emails.owner);
    unitClient = await signIn(emails.outsider);

    const created = await adminClient.rpc('create_community_for_current_user', {
      p_name: `PH US2 ${suffix}`,
      p_contact_name: 'Admin US2',
      p_province: 'Panamá',
      p_currency: 'USD',
      p_due_day: 10,
      p_late_fee_bps: 1_000,
      p_reserve_rate_bps: 100,
    });
    if (created.error) throw new Error(created.error.message);
    communityId = created.data as string;

    const person = await adminClient
      .from('people')
      .select('id')
      .eq('auth_user_id', adminUserId)
      .single();
    adminPersonId = (person.data as { id: string }).id;

    const rows = UNIT_COEFFICIENTS.map((unit) => ({
      tower: unit.code.startsWith('A') ? 'Torre A' : 'Torre B',
      code: unit.code,
      area_m2: 90,
      coefficient_bps: unit.bps,
      owner_name: unit.code === 'A-101' ? 'Luis Pérez' : null,
      owner_email: unit.code === 'A-101' ? emails.owner : null,
      owner_phone: null,
    }));
    const imported = await adminClient.rpc('import_community_rows', {
      p_community_id: communityId,
      p_rows: rows,
      p_tolerance_bps: 0,
    });
    if (imported.error) throw new Error(imported.error.message);

    const units = await adminClient
      .from('units')
      .select('id, code')
      .eq('community_id', communityId);
    for (const unit of (units.data ?? []) as Array<{ id: string; code: string }>) {
      unitIds[unit.code] = unit.id;
    }
  });

  it('crea por defecto el plan de cuentas de la comunidad', async () => {
    const accounts = await adminClient
      .from('ledger_accounts')
      .select('code')
      .eq('community_id', communityId)
      .order('code');
    expect(accounts.error).toBeNull();
    expect((accounts.data ?? []).map((row) => (row as { code: string }).code)).toEqual([
      '1010',
      '1100',
      '4000',
      '4010',
      '4200',
      '4300',
      '5000',
      '5100',
    ]);
  });

  it('emite la facturación del período con fondo y es idempotente', async () => {
    const created = await adminClient.rpc('create_billing_period', {
      p_community_id: communityId,
      p_period: periodJan,
    });
    expect(created.error).toBeNull();
    periodJanId = created.data as string;

    const again = await adminClient.rpc('create_billing_period', {
      p_community_id: communityId,
      p_period: periodJan,
    });
    expect(again.data).toBe(periodJanId);

    const invalidPeriod = await adminClient.rpc('create_billing_period', {
      p_community_id: communityId,
      p_period: '2025-13',
    });
    expect(invalidPeriod.error).not.toBeNull();

    const { result, totals } = await issuePeriod(adminClient, periodJanId, 100_000, 100);
    expect(result.error).toBeNull();
    expect(result.data).toMatchObject({
      period: periodJan,
      charges_created: 4,
      ordinary_total_cents: 100_000,
      reserve_total_cents: 1_000,
      total_cents: 101_000,
      replayed: false,
    });
    expect(totals.totalCents).toBe(101_000);

    const charges = await adminClient
      .from('charges')
      .select('id, unit_id, folio, kind, description, amount_cents, due_date, status')
      .eq('community_id', communityId)
      .eq('period_id', periodJanId);
    expect(charges.error).toBeNull();
    const chargeRows = (charges.data ?? []) as Array<{
      id: string;
      unit_id: string;
      folio: string;
      kind: string;
      amount_cents: number;
      due_date: string;
      status: string;
    }>;
    expect(chargeRows).toHaveLength(4);
    expect(chargeRows.every((charge) => charge.kind === 'ordinary')).toBe(true);
    expect(chargeRows.every((charge) => charge.due_date === '2025-01-10')).toBe(true);
    expect(chargeRows.every((charge) => charge.status === 'open')).toBe(true);
    expect(chargeRows.every((charge) => /^C-202501-\d{5}$/.test(charge.folio))).toBe(true);
    const amountByUnit = Object.fromEntries(chargeRows.map((c) => [c.unit_id, Number(c.amount_cents)]));
    expect(amountByUnit[unitIds['A-101'] as string]).toBe(30_300);
    expect(amountByUnit[unitIds['A-102'] as string]).toBe(20_200);
    expect(amountByUnit[unitIds['B-101'] as string]).toBe(40_400);
    expect(amountByUnit[unitIds['B-102'] as string]).toBe(10_100);

    const items = await adminClient
      .from('charge_items')
      .select('kind, amount_cents')
      .eq('community_id', communityId);
    const itemRows = (items.data ?? []) as Array<{ kind: string; amount_cents: number }>;
    expect(itemRows).toHaveLength(8);
    expect(itemRows.filter((i) => i.kind === 'ordinary').reduce((s, i) => s + Number(i.amount_cents), 0)).toBe(100_000);
    expect(itemRows.filter((i) => i.kind === 'reserve').reduce((s, i) => s + Number(i.amount_cents), 0)).toBe(1_000);

    // Libro mayor: 4 transacciones de cargo, cada una cuadrada y con cuentas correctas.
    const txns = await adminClient
      .from('ledger_transactions')
      .select('id, kind, idempotency_key, entries:ledger_entries(account_id, unit_id, debit_cents, credit_cents)')
      .eq('community_id', communityId)
      .eq('kind', 'charge');
    expect(txns.error).toBeNull();
    const txnRows = (txns.data ?? []) as unknown as Array<{
      id: string;
      idempotency_key: string;
      entries: Array<{ account_id: string; unit_id: string | null; debit_cents: number; credit_cents: number }>;
    }>;
    expect(txnRows).toHaveLength(4);
    let totalDebits = 0;
    let totalCredits = 0;
    for (const txn of txnRows) {
      const debits = txn.entries.reduce((s, e) => s + Number(e.debit_cents), 0);
      const credits = txn.entries.reduce((s, e) => s + Number(e.credit_cents), 0);
      expect(debits).toBe(credits);
      expect(txn.entries.filter((e) => e.unit_id !== null)).toHaveLength(1);
      totalDebits += debits;
      totalCredits += credits;
    }
    expect(totalDebits).toBe(101_000);
    expect(totalCredits).toBe(101_000);

    const balances = await adminClient
      .from('unit_balances')
      .select('unit_id, balance_cents')
      .eq('community_id', communityId);
    const balanceByUnit = Object.fromEntries(
      ((balances.data ?? []) as Array<{ unit_id: string; balance_cents: number }>).map((row) => [
        row.unit_id,
        Number(row.balance_cents),
      ]),
    );
    expect(balanceByUnit[unitIds['A-101'] as string]).toBe(30_300);

    // Re-emisión: no duplica cargos ni asientos.
    const replay = await issuePeriod(adminClient, periodJanId, 100_000, 100);
    expect(replay.result.error).toBeNull();
    expect(replay.result.data).toMatchObject({ replayed: true, charges_created: 4, total_cents: 101_000 });
    const chargesAfter = await adminClient
      .from('charges')
      .select('id', { count: 'exact', head: true })
      .eq('community_id', communityId);
    expect(chargesAfter.count).toBe(4);
    const txnsAfter = await adminClient
      .from('ledger_transactions')
      .select('id', { count: 'exact', head: true })
      .eq('community_id', communityId)
      .eq('kind', 'charge');
    expect(txnsAfter.count).toBe(4);
  });

  it('rechaza repartos no proporcionales o con fondo insuficiente', async () => {
    const createdFeb = await adminClient.rpc('create_billing_period', {
      p_community_id: communityId,
      p_period: periodFeb,
    });
    periodFebId = createdFeb.data as string;

    const badShare = await adminClient.rpc('issue_billing_period', {
      p_community_id: communityId,
      p_period_id: periodFebId,
      p_ordinary_total_cents: 50_000,
      p_reserve_total_cents: 500,
      p_lines: [
        { unit_id: unitIds['A-101'], ordinary_cents: 1_000, reserve_cents: 10 },
        { unit_id: unitIds['A-102'], ordinary_cents: 10_000, reserve_cents: 100 },
        { unit_id: unitIds['B-101'], ordinary_cents: 20_000, reserve_cents: 200 },
        { unit_id: unitIds['B-102'], ordinary_cents: 19_000, reserve_cents: 190 },
      ],
    });
    expect(badShare.error?.message).toMatch(/no proporcional/i);

    const lowReserve = await adminClient.rpc('issue_billing_period', {
      p_community_id: communityId,
      p_period_id: periodFebId,
      p_ordinary_total_cents: 50_000,
      p_reserve_total_cents: 100,
      p_lines: billingUnits().map((unit) => ({
        unit_id: unit.id,
        ordinary_cents: Math.round((50_000 * unit.coefficientBps) / 10_000),
        reserve_cents: Math.floor((100 * unit.coefficientBps) / 10_000),
      })),
    });
    expect(lowReserve.error?.message).toMatch(/Fondo para Imprevistos/i);

    // Emisión válida del segundo período (B/. 500 → 50 000 + 500 de fondo).
    const { result } = await issuePeriod(adminClient, periodFebId, 50_000, 100);
    expect(result.error).toBeNull();
    expect(result.data).toMatchObject({ charges_created: 4, total_cents: 50_500 });
  });

  it('calcula recargos por mora idempotentes, sin capitalizar y con tope legal', async () => {
    const first = await adminClient.rpc('run_late_fees', {
      p_community_id: communityId,
      p_cutoff_date: '2025-03-15',
      p_idempotency_key: 'test-cutoff-1',
    });
    expect(first.error).toBeNull();
    // 10 % de cada cargo vencido: (30 300 + 20 200 + 40 400 + 10 100) = 101 000 → 10 100
    // más el período de febrero (50 500) → 5 050. Total 15 150.
    const expected = [30_300, 20_200, 40_400, 10_100, 15_150, 10_100, 20_200, 5_050].reduce(
      (sum, amount) => sum + computeLateFeeCents(amount, 1_000),
      0,
    );
    expect(expected).toBe(15_150);
    expect(first.data).toMatchObject({ fees_created: 8, total_cents: 15_150, replayed: false });

    const replay = await adminClient.rpc('run_late_fees', {
      p_community_id: communityId,
      p_cutoff_date: '2025-03-15',
      p_idempotency_key: 'test-cutoff-1',
    });
    expect(replay.data).toMatchObject({ fees_created: 8, total_cents: 15_150, replayed: true });

    // Nueva corrida más tarde: los cargos ya recargados no se vuelven a recargar.
    const later = await adminClient.rpc('run_late_fees', {
      p_community_id: communityId,
      p_cutoff_date: '2025-06-30',
      p_idempotency_key: 'test-cutoff-2',
    });
    expect(later.error).toBeNull();
    expect(later.data).toMatchObject({ fees_created: 0, total_cents: 0, replayed: false });

    const fines = await adminClient
      .from('charges')
      .select('description, amount_cents, kind, source_key')
      .eq('community_id', communityId)
      .eq('kind', 'fine');
    const fineRows = (fines.data ?? []) as Array<{ description: string; amount_cents: number; source_key: string }>;
    expect(fineRows).toHaveLength(8);
    expect(fineRows.every((row) => row.description.startsWith('Recargo por mora'))).toBe(true);
    expect(fineRows.every((row) => row.source_key.startsWith('latefee:'))).toBe(true);

    // A-101 (2025-01): 30 300 + 3 030 = 33 330; (2025-02): 15 150 + 1 515.
    const balances = await adminClient
      .from('unit_balances')
      .select('unit_id, balance_cents')
      .eq('community_id', communityId)
      .eq('unit_id', unitIds['A-101'] as string)
      .single();
    expect(Number((balances.data as { balance_cents: number }).balance_cents)).toBe(30_300 + 3_030 + 15_150 + 1_515);

    // Un usuario ajeno no puede ejecutar recargos.
    const forbidden = await unitClient.rpc('run_late_fees', {
      p_community_id: communityId,
      p_cutoff_date: '2025-03-15',
      p_idempotency_key: 'outsider',
    });
    expect(forbidden.error?.message).toMatch(/FORBIDDEN/i);
  });

  it('crea cargos manuales para una unidad o repartidos por coeficiente', async () => {
    const single = await adminClient.rpc('create_manual_charges', {
      p_community_id: communityId,
      p_kind: 'extraordinary',
      p_description: 'Reparación de ascensor',
      p_due_date: '2025-02-20',
      p_total_cents: 45_000,
      p_lines: [{ unit_id: unitIds['A-101'], amount_cents: 45_000 }],
    });
    expect(single.error).toBeNull();
    expect(single.data).toMatchObject({ charges_created: 1, total_cents: 45_000 });

    const total = 10_000;
    const lines = allocateManualCharge(total, billingUnits()).map((line) => ({
      unit_id: line.unitId,
      amount_cents: line.amountCents,
    }));
    expect(lines).toHaveLength(4);
    const distributed = await adminClient.rpc('create_manual_charges', {
      p_community_id: communityId,
      p_kind: 'service',
      p_description: 'Cerrajería de portón',
      p_due_date: '2025-02-20',
      p_total_cents: total,
      p_lines: lines,
    });
    expect(distributed.error).toBeNull();
    expect(distributed.data).toMatchObject({ charges_created: 4, total_cents: 10_000 });

    const badKind = await adminClient.rpc('create_manual_charges', {
      p_community_id: communityId,
      p_kind: 'ordinary',
      p_description: 'No permitido',
      p_due_date: '2025-02-20',
      p_total_cents: 100,
      p_lines: [{ unit_id: unitIds['A-101'], amount_cents: 100 }],
    });
    expect(badKind.error?.message).toMatch(/tipo de cargo inválido/i);

    const notProportional = await adminClient.rpc('create_manual_charges', {
      p_community_id: communityId,
      p_kind: 'service',
      p_description: 'Reparto injusto',
      p_due_date: '2025-02-20',
      p_total_cents: 10_000,
      p_lines: [
        { unit_id: unitIds['A-101'], amount_cents: 9_000 },
        { unit_id: unitIds['A-102'], amount_cents: 1_000 },
      ],
    });
    expect(notProportional.error).not.toBeNull();

    const mismatched = await adminClient.rpc('create_manual_charges', {
      p_community_id: communityId,
      p_kind: 'service',
      p_description: 'No cuadra',
      p_due_date: '2025-02-20',
      p_total_cents: 10_000,
      p_lines: [{ unit_id: unitIds['A-101'], amount_cents: 9_999 }],
    });
    expect(mismatched.error?.message).toMatch(/no suman/i);
  });

  it('guarda presupuesto anual con Fondo para Imprevistos ≥ 1 %', async () => {
    const belowReserve = await adminClient.rpc('upsert_budget', {
      p_community_id: communityId,
      p_year: 2025,
      p_reserve_annual_cents: 11_999,
      p_lines: [{ category: 'Cuotas ordinarias', kind: 'income', annual_cents: 1_200_000 }],
    });
    expect(belowReserve.error?.message).toMatch(/Fondo para Imprevistos/i);

    const saved = await adminClient.rpc('upsert_budget', {
      p_community_id: communityId,
      p_year: 2025,
      p_reserve_annual_cents: 12_000,
      p_lines: [
        { category: 'Cuotas ordinarias', kind: 'income', annual_cents: 1_200_000 },
        { category: 'Fondo para Imprevistos', kind: 'reserve', annual_cents: 12_000 },
        { category: 'Vigilancia', kind: 'expense', annual_cents: 600_000 },
      ],
    });
    expect(saved.error).toBeNull();
    expect(saved.data).toMatchObject({
      year: 2025,
      reserve_annual_cents: 12_000,
      required_reserve_cents: 12_000,
      lines_count: 3,
    });

    const budget = await adminClient
      .from('budgets')
      .select('id, reserve_annual_cents, budget_lines(category, kind, annual_cents, monthly_cents)')
      .eq('community_id', communityId)
      .eq('year', 2025)
      .single();
    expect(budget.error).toBeNull();
    const budgetRow = budget.data as unknown as {
      reserve_annual_cents: number;
      budget_lines: Array<{ category: string; kind: string; annual_cents: number; monthly_cents: number }>;
    };
    expect(Number(budgetRow.reserve_annual_cents)).toBe(12_000);
    expect(budgetRow.budget_lines).toHaveLength(3);
    const incomeLine = budgetRow.budget_lines.find((line) => line.kind === 'income');
    expect(Number(incomeLine?.monthly_cents)).toBe(100_000);

    const fund = await adminClient
      .from('funds')
      .select('target_cents, kind')
      .eq('community_id', communityId)
      .single();
    expect(fund.error).toBeNull();
    expect(fund.data).toMatchObject({ kind: 'reserve' });
    expect(Number((fund.data as { target_cents: number }).target_cents)).toBe(12_000);

    // Re-guardar reemplaza líneas sin duplicar.
    const updated = await adminClient.rpc('upsert_budget', {
      p_community_id: communityId,
      p_year: 2025,
      p_reserve_annual_cents: 24_000,
      p_lines: [
        { category: 'Cuotas ordinarias', kind: 'income', annual_cents: 1_200_000 },
        { category: 'Fondo para Imprevistos', kind: 'reserve', annual_cents: 24_000 },
      ],
    });
    expect(updated.error).toBeNull();
    const linesAfter = await adminClient
      .from('budget_lines')
      .select('id', { count: 'exact', head: true })
      .eq('community_id', communityId);
    expect(linesAfter.count).toBe(2);

    // La propietaria no puede editar el presupuesto (FORBIDDEN).
    const forbidden = await ownerClient.rpc('upsert_budget', {
      p_community_id: communityId,
      p_year: 2025,
      p_reserve_annual_cents: 12_000,
      p_lines: [{ category: 'Cuotas ordinarias', kind: 'income', annual_cents: 1_200_000 }],
    });
    expect(forbidden.error?.message).toMatch(/FORBIDDEN/i);
  });

  it('emite estado de cuenta desde el libro mayor y respeta RLS por unidad', async () => {
    const token = createInvitationToken();
    const invitation = await adminClient.from('invitations').insert({
      community_id: communityId,
      email: emails.owner,
      role: 'owner',
      unit_id: unitIds['A-101'],
      token_hash: hashInvitationToken(token),
      expires_at: invitationExpiresAt(),
      created_by: adminPersonId,
    });
    expect(invitation.error).toBeNull();
    const accepted = await ownerClient.rpc('accept_invitation', {
      p_token: token,
      p_full_name: 'Luis Pérez',
      p_accept_terms: true,
    });
    expect(accepted.error).toBeNull();

    // La propietaria solo ve cargos de su unidad.
    const ownerCharges = await ownerClient
      .from('charges')
      .select('unit_id, kind, amount_cents')
      .eq('community_id', communityId);
    expect(ownerCharges.error).toBeNull();
    const ownerRows = (ownerCharges.data ?? []) as Array<{ unit_id: string }>;
    expect(ownerRows.length).toBeGreaterThan(0);
    expect(new Set(ownerRows.map((row) => row.unit_id))).toEqual(new Set([unitIds['A-101']]));

    const outsiderCharges = await unitClient.from('charges').select('id').eq('community_id', communityId);
    expect(outsiderCharges.error).toBeNull();
    expect(outsiderCharges.data).toEqual([]);

    const outsiderStatement = await loadUnitStatement(unitClient, unitIds['A-101'] as string, '2020-01-01', '2030-12-31');
    expect(outsiderStatement).toBeNull();

    const statement = await loadUnitStatement(
      ownerClient,
      unitIds['A-101'] as string,
      '2020-01-01',
      '2030-12-31',
      communityId,
    );
    expect(statement).not.toBeNull();
    // A-101: 30 300 + 3 030 (mora ene) + 15 150 + 1 515 (mora feb) + 45 000 (extraordinaria)
    // + 3 000 (servicio) = 97 995.
    const expectedClosing = 30_300 + 3_030 + 15_150 + 1_515 + 45_000 + 3_000;
    expect(statement?.openingBalanceCents).toBe(0);
    expect(statement?.closingBalanceCents).toBe(expectedClosing);
    expect(statement?.lines).toHaveLength(6);
    expect(statement?.lines.some((line) => line.description === 'Cuota ordinaria 2025-01')).toBe(true);
    expect(statement?.lines.some((line) => line.description === 'Reparación de ascensor')).toBe(true);
    expect(statement?.lines.some((line) => line.kind === 'late_fee')).toBe(true);

    const viewBalance = await adminClient
      .from('unit_balances')
      .select('balance_cents')
      .eq('community_id', communityId)
      .eq('unit_id', unitIds['A-101'] as string)
      .single();
    expect(Number((viewBalance.data as { balance_cents: number }).balance_cents)).toBe(expectedClosing);

    // Todos los asientos se crearon hoy (hora de Panamá): el corte de hoy los incluye
    // y un rango en el pasado queda vacío con saldo inicial 0.
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Panama',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const todayStatement = await loadUnitStatement(
      ownerClient,
      unitIds['A-101'] as string,
      today,
      today,
      communityId,
    );
    expect(todayStatement?.openingBalanceCents).toBe(0);
    expect(todayStatement?.closingBalanceCents).toBe(expectedClosing);
    expect(todayStatement?.lines).toHaveLength(6);

    const pastStatement = await loadUnitStatement(
      ownerClient,
      unitIds['A-101'] as string,
      '2020-01-01',
      '2020-12-31',
      communityId,
    );
    expect(pastStatement?.openingBalanceCents).toBe(0);
    expect(pastStatement?.closingBalanceCents).toBe(0);
    expect(pastStatement?.lines).toEqual([]);

    // La propietaria ve el presupuesto (lectura) pero no los late_fee_runs.
    const budgets = await ownerClient
      .from('budgets')
      .select('year')
      .eq('community_id', communityId);
    expect(budgets.data).toEqual([{ year: 2025 }]);
    const runs = await ownerClient
      .from('late_fee_runs')
      .select('id')
      .eq('community_id', communityId);
    expect(runs.data).toEqual([]);
  });
});
