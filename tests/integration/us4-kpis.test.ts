import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadKpiInput, type KpiRpcRow } from '@/lib/api/kpi-data';
import { allocateOrdinary, allocationTotals } from '@/modules/billing/billing';
import { computeKpis } from '@/modules/ledger/reports';
import { feeForProvider } from '@/modules/payments/fees';

/**
 * Integración US4 contra Supabase local: KPIs derivados del libro mayor (RPC,
 * vista y TS coinciden), identidades contables, RLS de junta/ajenos y
 * rendimiento con 500 unidades.
 */

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey =
  process.env.SUPABASE_ANON_KEY ??
  process.env.SUPABASE_PUBLISHABLE_KEY ??
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY;

const enabled = process.env.RUN_INTEGRATION === '1' && Boolean(url && anonKey && serviceKey);
const describeIf = enabled ? describe : describe.skip;

const PASSWORD = 'NoovaPH-us4-2026!';
const suffix = Date.now().toString(36);
const emails = {
  admin: `us4-admin-${suffix}@test.noova.local`,
  board: `us4-board-${suffix}@test.noova.local`,
  outsider: `us4-outsider-${suffix}@test.noova.local`,
};

const UNITS = [
  { code: 'A-101', bps: 3_000 },
  { code: 'A-102', bps: 2_000 },
  { code: 'B-101', bps: 4_000 },
  { code: 'B-102', bps: 1_000 },
];

function panamaToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Panama',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

describeIf('US4 — KPIs del panel derivados del libro mayor (Supabase local)', () => {
  let admin: SupabaseClient;
  let adminClient: SupabaseClient;
  let boardClient: SupabaseClient;
  let outsiderClient: SupabaseClient;
  let communityId = '';
  const unitIds: Record<string, string> = {};

  async function createUser(email: string): Promise<string> {
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: 'Usuario US4' },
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

  beforeAll(async () => {
    admin = createClient(url as string, serviceKey as string, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const boardUserId = await createUser(emails.board);
    await createUser(emails.outsider);
    await createUser(emails.admin);
    adminClient = await signIn(emails.admin);
    boardClient = await signIn(emails.board);
    outsiderClient = await signIn(emails.outsider);

    const created = await adminClient.rpc('create_community_for_current_user', {
      p_name: `PH US4 ${suffix}`,
      p_contact_name: 'Admin US4',
      p_province: 'Panamá',
      p_currency: 'USD',
      p_due_day: 10,
      p_late_fee_bps: 0,
      p_reserve_rate_bps: 100,
    });
    if (created.error) throw new Error(created.error.message);
    communityId = created.data as string;

    // Persona + membresía de junta directiva (sin unidad asignada).
    const boardPerson = await admin
      .from('people')
      .insert({ auth_user_id: boardUserId, full_name: 'Junta US4', email: emails.board })
      .select('id')
      .single();
    if (boardPerson.error) throw new Error(boardPerson.error.message);
    const boardMembership = await admin.from('memberships').insert({
      community_id: communityId,
      person_id: (boardPerson.data as { id: string }).id,
      role: 'board_member',
      status: 'active',
    });
    if (boardMembership.error) throw new Error(boardMembership.error.message);

    const imported = await adminClient.rpc('import_community_rows', {
      p_community_id: communityId,
      p_rows: UNITS.map((unit) => ({
        tower: unit.code.startsWith('A') ? 'Torre A' : 'Torre B',
        code: unit.code,
        area_m2: 90,
        coefficient_bps: unit.bps,
        owner_name: null,
        owner_email: null,
        owner_phone: null,
      })),
      p_tolerance_bps: 0,
    });
    if (imported.error) throw new Error(imported.error.message);

    const units = await adminClient.from('units').select('id, code').eq('community_id', communityId);
    for (const unit of (units.data ?? []) as Array<{ id: string; code: string }>) {
      unitIds[unit.code] = unit.id;
    }

    // Facturación 2026-01: 100 000 ordinarios (+ 1 000 de fondo) = 101 000 en cargos.
    const period = await adminClient.rpc('create_billing_period', {
      p_community_id: communityId,
      p_period: '2026-01',
    });
    if (period.error) throw new Error(period.error.message);
    const allocations = allocateOrdinary(
      100_000,
      UNITS.map((unit) => ({ id: unitIds[unit.code] as string, coefficientBps: unit.bps })),
      100,
    );
    const totals = allocationTotals(allocations);
    const issued = await adminClient.rpc('issue_billing_period', {
      p_community_id: communityId,
      p_period_id: period.data as string,
      p_ordinary_total_cents: totals.ordinaryTotalCents,
      p_reserve_total_cents: totals.reserveTotalCents,
      p_lines: allocations.map((line) => ({
        unit_id: line.unitId,
        ordinary_cents: line.ordinaryCents,
        reserve_cents: line.reserveCents,
      })),
      p_idempotency_key: 'us4:2026-01',
    });
    if (issued.error) throw new Error(issued.error.message);

    // Pago online de A-101 (30 300 con comisión 758 → banco 29 542).
    const fee = feeForProvider('mock', 'yappy', 30_300, 'community');
    const intentId = randomUUID();
    const intent = await adminClient.rpc('create_payment_intent', {
      p_id: intentId,
      p_community_id: communityId,
      p_unit_id: unitIds['A-101'],
      p_provider: 'mock',
      p_method: 'yappy',
      p_amount_cents: 30_300,
      p_fee_cents: fee.feeCents,
      p_fee_payer: fee.feePayer,
      p_charge_cents: fee.chargeCents,
      p_net_cents: fee.netCents,
      p_currency: 'USD',
      p_provider_ref: 'mock_pi_us4_a101',
      p_checkout_url: 'http://127.0.0.1:3100/pagar/x',
      p_qr_data: null,
      p_idempotency_key: 'us4:intent-a101',
      p_expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
    });
    if (intent.error) throw new Error(intent.error.message);
    const paid = await adminClient.rpc('apply_payment', {
      p_community_id: communityId,
      p_intent_id: intentId,
      p_unit_id: null,
      p_provider: 'mock',
      p_method: 'yappy',
      p_provider_ref: 'mock_pi_us4_a101',
      p_amount_cents: 30_300,
      p_idempotency_key: 'psp:mock:us4-evt-1',
      p_paid_at: null,
    });
    if (paid.error) throw new Error(paid.error.message);

    // Pago manual parcial de A-102 (5 000) y pago con exceso de B-101 (50 000).
    const partial = await adminClient.rpc('apply_payment', {
      p_community_id: communityId,
      p_intent_id: null,
      p_unit_id: unitIds['A-102'],
      p_provider: 'manual',
      p_method: 'cash',
      p_provider_ref: 'manual-us4-a102',
      p_amount_cents: 5_000,
      p_idempotency_key: 'manual:us4-a102',
      p_paid_at: null,
    });
    if (partial.error) throw new Error(partial.error.message);
    const excess = await adminClient.rpc('apply_payment', {
      p_community_id: communityId,
      p_intent_id: null,
      p_unit_id: unitIds['B-101'],
      p_provider: 'manual',
      p_method: 'transfer',
      p_provider_ref: 'manual-us4-b101',
      p_amount_cents: 50_000,
      p_idempotency_key: 'manual:us4-b101',
      p_paid_at: null,
    });
    if (excess.error) throw new Error(excess.error.message);
  });

  it('la RPC community_kpis coincide con el cálculo TS y con el libro mayor', async () => {
    const today = panamaToday();
    const month = today.slice(0, 7);

    const rpc = await adminClient.rpc('community_kpis', {
      p_community_id: communityId,
      p_month: month,
      p_as_of: today,
    });
    expect(rpc.error).toBeNull();
    const row = rpc.data as unknown as KpiRpcRow;
    expect(row).toMatchObject({
      as_of: today,
      month,
      collection_cents: 85_300,
      collection_count: 3,
      expenses_cents: 758,
      expenses_count: 1,
      cash_cents: 84_542,
      reserve_balance_cents: 1_000,
      receivables_ledger_cents: 15_700,
      credit_balance_cents: 9_600,
      open_receivables_cents: 25_300,
      overdue_cents: 25_300,
      overdue_charges: 2,
      delinquency_rate_bps: 10_000,
      units_total: 4,
      units_delinquent: 2,
      units_up_to_date: 2,
    });

    // Misma cifra calculada en TS sobre las filas crudas del libro mayor.
    const input = await loadKpiInput(adminClient, communityId, month, today, 'USD');
    const kpis = computeKpis(input);
    expect(kpis.collectionCents).toBe(row.collection_cents);
    expect(kpis.expensesCents).toBe(row.expenses_cents);
    expect(kpis.cashCents).toBe(row.cash_cents);
    expect(kpis.reserveBalanceCents).toBe(row.reserve_balance_cents);
    expect(kpis.receivablesLedgerCents).toBe(row.receivables_ledger_cents);
    expect(kpis.creditBalanceCents).toBe(row.credit_balance_cents);
    expect(kpis.openReceivablesCents).toBe(row.open_receivables_cents);
    expect(kpis.overdueCents).toBe(row.overdue_cents);
    expect(kpis.overdueCharges).toBe(row.overdue_charges);
    expect(kpis.delinquencyRateBps).toBe(row.delinquency_rate_bps);
    expect(kpis.unitsDelinquent).toBe(row.units_delinquent);
    expect(kpis.unitsUpToDate).toBe(row.units_up_to_date);

    // Identidades contables contra el libro mayor.
    expect(kpis.openReceivablesCents).toBe(kpis.receivablesLedgerCents + kpis.creditBalanceCents);
    const incomeTotal = input.entries
      .filter((entry) => entry.accountType === 'income')
      .reduce((sum, entry) => sum + entry.creditCents - entry.debitCents, 0);
    const expenseTotal = input.entries
      .filter((entry) => entry.accountType === 'expense')
      .reduce((sum, entry) => sum + entry.debitCents - entry.creditCents, 0);
    expect(kpis.cashCents + kpis.receivablesLedgerCents).toBe(incomeTotal - expenseTotal);
    expect(incomeTotal - expenseTotal).toBe(100_242);

    // La vista community_kpis (hoy) devuelve los mismos números que la RPC.
    const view = await adminClient
      .from('community_kpis')
      .select('*')
      .eq('community_id', communityId)
      .single();
    expect(view.error).toBeNull();
    expect(view.data).toMatchObject({
      collection_month_cents: 85_300,
      expenses_month_cents: 758,
      cash_cents: 84_542,
      open_receivables_cents: 25_300,
      overdue_cents: 25_300,
      delinquency_rate_bps: 10_000,
      units_total: 4,
      units_delinquent: 2,
    });

    // Un corte anterior a los pagos deja la recaudación en cero.
    const early = await adminClient.rpc('community_kpis', {
      p_community_id: communityId,
      p_month: '2020-01',
      p_as_of: '2020-01-31',
    });
    expect(early.error).toBeNull();
    expect(early.data).toMatchObject({
      collection_cents: 0,
      cash_cents: 0,
      overdue_cents: 0,
      units_delinquent: 0,
      units_up_to_date: 4,
      // La cartera abierta es una foto del estado actual de los cargos.
      open_receivables_cents: 25_300,
    });
  });

  it('junta directiva lee el panel y la auditoría; un ajeno no ve nada', async () => {
    const today = panamaToday();
    const boardRpc = await boardClient.rpc('community_kpis', {
      p_community_id: communityId,
      p_month: today.slice(0, 7),
      p_as_of: today,
    });
    expect(boardRpc.error).toBeNull();
    expect((boardRpc.data as { collection_cents: number }).collection_cents).toBe(85_300);

    // La junta ve todos los asientos de su PH (política 0008) y la auditoría.
    const boardEntries = await boardClient
      .from('ledger_entries')
      .select('id, unit_id')
      .eq('community_id', communityId);
    expect((boardEntries.data ?? []).length).toBeGreaterThan(6);
    expect(
      new Set(
        ((boardEntries.data ?? []) as Array<{ unit_id: string | null }>)
          .map((row) => row.unit_id)
          .filter(Boolean),
      ).size,
    ).toBe(4);

    const boardAudit = await boardClient
      .from('audit_log')
      .select('action')
      .eq('community_id', communityId)
      .eq('action', 'payment.succeeded');
    expect((boardAudit.data ?? []).length).toBeGreaterThanOrEqual(1);

    // Ajeno: RPC y vista le niegan el acceso.
    const outsiderRpc = await outsiderClient.rpc('community_kpis', {
      p_community_id: communityId,
      p_month: today.slice(0, 7),
      p_as_of: today,
    });
    expect(outsiderRpc.error?.message).toMatch(/FORBIDDEN/i);
    const outsiderView = await outsiderClient
      .from('community_kpis')
      .select('community_id')
      .eq('community_id', communityId);
    expect(outsiderView.data ?? []).toEqual([]);
    const outsiderAudit = await outsiderClient.from('audit_log').select('id').eq('community_id', communityId);
    expect(outsiderAudit.data ?? []).toEqual([]);
  });

  it(
    'con 500 unidades el panel responde en menos de 3 segundos y cuadra',
    async () => {
      const big = await adminClient.rpc('create_community_for_current_user', {
        p_name: `PH US4 500 ${suffix}`,
        p_contact_name: 'Admin 500',
        p_province: 'Panamá',
        p_currency: 'USD',
        p_due_day: 5,
        p_late_fee_bps: 0,
        p_reserve_rate_bps: 100,
      });
      if (big.error) throw new Error(big.error.message);
      const bigId = big.data as string;

      const rows = Array.from({ length: 500 }, (_, index) => ({
        tower: `Torre ${Math.floor(index / 50) + 1}`,
        code: `U-${String(index + 1).padStart(3, '0')}`,
        area_m2: 70,
        coefficient_bps: 20,
        owner_name: null,
        owner_email: null,
        owner_phone: null,
      }));
      const imported = await adminClient.rpc('import_community_rows', {
        p_community_id: bigId,
        p_rows: rows,
        p_tolerance_bps: 0,
      });
      expect(imported.error).toBeNull();
      expect(imported.data).toMatchObject({ units_created: 500, coefficient_sum_bps: 10_000 });

      const today = panamaToday();
      const started = Date.now();
      const rpc = await adminClient.rpc('community_kpis', {
        p_community_id: bigId,
        p_month: today.slice(0, 7),
        p_as_of: today,
      });
      const elapsed = Date.now() - started;
      expect(rpc.error).toBeNull();
      expect(rpc.data).toMatchObject({
        units_total: 500,
        units_up_to_date: 500,
        collection_cents: 0,
        open_receivables_cents: 0,
      });
      expect(elapsed).toBeLessThan(3000);
    },
    90_000,
  );
});
