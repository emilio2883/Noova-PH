import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadUnitStatement } from '@/lib/api/statement-data';
import {
  allocateOrdinary,
  allocationTotals,
} from '@/modules/billing/billing';
import {
  createInvitationToken,
  hashInvitationToken,
  invitationExpiresAt,
} from '@/modules/communities/members';
import { feeForProvider } from '@/modules/payments/fees';

/**
 * Integración US3 contra Supabase local: intento de pago, webhook apply_payment
 * idempotente, FIFO, saldo a favor, reembolso con reversión, conciliación
 * bancaria y aislamiento RLS por unidad.
 */

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey =
  process.env.SUPABASE_ANON_KEY ??
  process.env.SUPABASE_PUBLISHABLE_KEY ??
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY;

const enabled = process.env.RUN_INTEGRATION === '1' && Boolean(url && anonKey && serviceKey);
const describeIf = enabled ? describe : describe.skip;

const PASSWORD = 'NoovaPH-us3-2026!';
const suffix = Date.now().toString(36);
const emails = {
  admin: `us3-admin-${suffix}@test.noova.local`,
  owner: `us3-owner-${suffix}@test.noova.local`,
  outsider: `us3-outsider-${suffix}@test.noova.local`,
};

const UNITS = [
  { code: 'A-101', bps: 3_000 },
  { code: 'A-102', bps: 2_000 },
  { code: 'B-101', bps: 4_000 },
  { code: 'B-102', bps: 1_000 },
];

describeIf('US3 — pagos, webhooks idempotentes, FIFO, reembolso y conciliación (Supabase local)', () => {
  let admin: SupabaseClient;
  let adminClient: SupabaseClient;
  let ownerClient: SupabaseClient;
  let outsiderClient: SupabaseClient;
  let communityId = '';
  let adminPersonId = '';
  const unitIds: Record<string, string> = {};
  const chargeIds: Record<string, string> = {};
  let intentA101 = '';
  let intentA102 = '';
  let paymentA101 = '';
  let paymentA102 = '';
  let receiptA101 = '';

  async function createUser(email: string): Promise<string> {
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: 'Usuario US3' },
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
    return UNITS.map((unit) => ({
      id: unitIds[unit.code] as string,
      coefficientBps: unit.bps,
    }));
  }

  async function issuePeriod(period: string, totalCents: number) {
    const created = await adminClient.rpc('create_billing_period', {
      p_community_id: communityId,
      p_period: period,
    });
    if (created.error) throw new Error(created.error.message);
    const allocations = allocateOrdinary(totalCents, billingUnits(), 100);
    const totals = allocationTotals(allocations);
    const issued = await adminClient.rpc('issue_billing_period', {
      p_community_id: communityId,
      p_period_id: created.data as string,
      p_ordinary_total_cents: totals.ordinaryTotalCents,
      p_reserve_total_cents: totals.reserveTotalCents,
      p_lines: allocations.map((line) => ({
        unit_id: line.unitId,
        ordinary_cents: line.ordinaryCents,
        reserve_cents: line.reserveCents,
      })),
      p_idempotency_key: `us3:${period}`,
    });
    if (issued.error) throw new Error(issued.error.message);
  }

  async function createIntent(params: {
    client: SupabaseClient;
    unitId: string;
    amountCents: number;
    method: string;
    providerRef: string;
    key: string;
  }): Promise<{ intentId: string; replayed: boolean }> {
    const fee = feeForProvider('mock', 'yappy', params.amountCents, 'community');
    const intentId = randomUUID();
    const result = await params.client.rpc('create_payment_intent', {
      p_id: intentId,
      p_community_id: communityId,
      p_unit_id: params.unitId,
      p_provider: 'mock',
      p_method: params.method,
      p_amount_cents: params.amountCents,
      p_fee_cents: fee.feeCents,
      p_fee_payer: fee.feePayer,
      p_charge_cents: fee.chargeCents,
      p_net_cents: fee.netCents,
      p_currency: 'USD',
      p_provider_ref: params.providerRef,
      p_checkout_url: `http://127.0.0.1:3100/pagar/${intentId}`,
      p_qr_data: `noova-ph://pagar/${intentId}`,
      p_idempotency_key: params.key,
      p_expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
    });
    if (result.error) throw new Error(result.error.message);
    const data = result.data as { intent: { id: string }; replayed: boolean };
    return { intentId: data.intent.id, replayed: data.replayed };
  }

  beforeAll(async () => {
    admin = createClient(url as string, serviceKey as string, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const adminUserId = await createUser(emails.admin);
    await createUser(emails.owner);
    await createUser(emails.outsider);
    adminClient = await signIn(emails.admin);
    ownerClient = await signIn(emails.owner);
    outsiderClient = await signIn(emails.outsider);

    const created = await adminClient.rpc('create_community_for_current_user', {
      p_name: `PH US3 ${suffix}`,
      p_contact_name: 'Admin US3',
      p_province: 'Panamá',
      p_currency: 'USD',
      p_due_day: 10,
      p_late_fee_bps: 0,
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

    const imported = await adminClient.rpc('import_community_rows', {
      p_community_id: communityId,
      p_rows: UNITS.map((unit) => ({
        tower: unit.code.startsWith('A') ? 'Torre A' : 'Torre B',
        code: unit.code,
        area_m2: 90,
        coefficient_bps: unit.bps,
        owner_name: unit.code === 'A-101' ? 'Luis Pérez' : null,
        owner_email: unit.code === 'A-101' ? emails.owner : null,
        owner_phone: null,
      })),
      p_tolerance_bps: 0,
    });
    if (imported.error) throw new Error(imported.error.message);

    const units = await adminClient.from('units').select('id, code').eq('community_id', communityId);
    for (const unit of (units.data ?? []) as Array<{ id: string; code: string }>) {
      unitIds[unit.code] = unit.id;
    }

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
    if (accepted.error) throw new Error(accepted.error.message);

    await issuePeriod('2026-01', 100_000);
    const janCharges = await adminClient
      .from('charges')
      .select('id, unit_id, amount_cents')
      .eq('community_id', communityId)
      .eq('kind', 'ordinary');
    for (const charge of (janCharges.data ?? []) as Array<{ id: string; unit_id: string; amount_cents: number }>) {
      const code = UNITS.find((unit) => unitIds[unit.code] === charge.unit_id)?.code;
      if (code) chargeIds[`${code}:2026-01`] = charge.id;
    }
  });

  it('crea intentos idempotentes, aplica el pago una sola vez y emite recibo', async () => {
    expect(chargeIds['A-101:2026-01']).toBeTruthy();

    // La propietaria de A-101 crea su intento (RLS: solo su unidad).
    const created = await createIntent({
      client: ownerClient,
      unitId: unitIds['A-101'] as string,
      amountCents: 30_300,
      method: 'yappy',
      providerRef: 'mock_pi_a101',
      key: 'intent:us3-a101',
    });
    expect(created.replayed).toBe(false);
    intentA101 = created.intentId;

    const replay = await createIntent({
      client: ownerClient,
      unitId: unitIds['A-101'] as string,
      amountCents: 30_300,
      method: 'yappy',
      providerRef: 'mock_pi_a101',
      key: 'intent:us3-a101',
    });
    expect(replay.replayed).toBe(true);
    expect(replay.intentId).toBe(intentA101);

    const intentRow = await adminClient
      .from('payment_intents')
      .select('provider, method, amount_cents, fee_cents, fee_payer, charge_cents, net_cents, status')
      .eq('id', intentA101)
      .single();
    expect(intentRow.data).toMatchObject({
      provider: 'mock',
      method: 'yappy',
      amount_cents: 30_300,
      fee_cents: 758,
      fee_payer: 'community',
      charge_cents: 30_300,
      net_cents: 29_542,
      status: 'pending',
    });

    // Un ajeno no puede crear intento para la unidad.
    const forbidden = await outsiderClient.rpc('create_payment_intent', {
      p_id: randomUUID(),
      p_community_id: communityId,
      p_unit_id: unitIds['A-101'],
      p_provider: 'mock',
      p_method: 'yappy',
      p_amount_cents: 100,
      p_fee_cents: 0,
      p_fee_payer: 'community',
      p_charge_cents: 100,
      p_net_cents: 100,
      p_currency: 'USD',
      p_provider_ref: 'mock_pi_x',
      p_checkout_url: 'http://x',
      p_qr_data: null,
      p_idempotency_key: 'intent:outsider',
      p_expires_at: new Date().toISOString(),
    });
    expect(forbidden.error?.message).toMatch(/FORBIDDEN/i);

    // Webhook aplicado: pago, cargo pagado, asiento balanceado, recibo.
    const applied = await adminClient.rpc('apply_payment', {
      p_community_id: communityId,
      p_intent_id: intentA101,
      p_unit_id: null,
      p_provider: 'mock',
      p_method: 'yappy',
      p_provider_ref: 'mock_pi_a101',
      p_amount_cents: 30_300,
      p_idempotency_key: 'psp:mock:evt_us3_1',
      p_paid_at: '2026-01-12T15:00:00.000Z',
    });
    expect(applied.error).toBeNull();
    const summary = applied.data as {
      payment_id: string;
      status: string;
      replayed: boolean;
      amount_cents: number;
      fee_cents: number;
      net_cents: number;
      credit_cents: number;
      receipt_id: string;
      receipt_folio: string;
      unit_balance_cents: number;
      allocations: Array<{ charge_id: string; amount_cents: number; folio: string }>;
    };
    expect(summary).toMatchObject({
      status: 'succeeded',
      replayed: false,
      amount_cents: 30_300,
      fee_cents: 758,
      net_cents: 29_542,
      credit_cents: 0,
      unit_balance_cents: 0,
    });
    expect(summary.receipt_folio).toMatch(/^REC-202601-\d{5}$/);
    expect(summary.allocations).toHaveLength(1);
    expect(summary.allocations[0]).toMatchObject({
      charge_id: chargeIds['A-101:2026-01'],
      amount_cents: 30_300,
    });
    paymentA101 = summary.payment_id;
    receiptA101 = summary.receipt_id;

    const charge = await adminClient
      .from('charges')
      .select('status')
      .eq('id', chargeIds['A-101:2026-01'] as string)
      .single();
    expect(charge.data).toEqual({ status: 'paid' });

    // Webhook duplicado (misma clave) y reentrega con otra clave misma referencia.
    const dupKey = await adminClient.rpc('apply_payment', {
      p_community_id: communityId,
      p_intent_id: intentA101,
      p_unit_id: null,
      p_provider: 'mock',
      p_method: 'yappy',
      p_provider_ref: 'mock_pi_a101',
      p_amount_cents: 30_300,
      p_idempotency_key: 'psp:mock:evt_us3_1',
      p_paid_at: '2026-01-12T15:00:00.000Z',
    });
    expect(dupKey.data).toMatchObject({ payment_id: paymentA101, replayed: true });
    const dupRef = await adminClient.rpc('apply_payment', {
      p_community_id: communityId,
      p_intent_id: intentA101,
      p_unit_id: null,
      p_provider: 'mock',
      p_method: 'yappy',
      p_provider_ref: 'mock_pi_a101',
      p_amount_cents: 30_300,
      p_idempotency_key: 'psp:mock:evt_us3_1_retry',
      p_paid_at: '2026-01-12T15:00:00.000Z',
    });
    expect(dupRef.data).toMatchObject({ payment_id: paymentA101, replayed: true });

    const counts = await adminClient
      .from('payments')
      .select('id', { count: 'exact', head: true })
      .eq('community_id', communityId);
    expect(counts.count).toBe(1);

    // Asiento del pago: 1010 banco (neto) + 5100 comisión = 1100 cartera (monto).
    const txns = await adminClient
      .from('ledger_transactions')
      .select('id, kind, entries:ledger_entries(account_id, unit_id, debit_cents, credit_cents)')
      .eq('community_id', communityId)
      .eq('kind', 'payment');
    const txnRows = (txns.data ?? []) as unknown as Array<{
      entries: Array<{ account_id: string; unit_id: string | null; debit_cents: number; credit_cents: number }>;
    }>;
    expect(txnRows).toHaveLength(1);
    const entries = txnRows[0]?.entries ?? [];
    expect(entries.reduce((sum, e) => sum + Number(e.debit_cents), 0)).toBe(30_300);
    expect(entries.reduce((sum, e) => sum + Number(e.credit_cents), 0)).toBe(30_300);
    expect(entries.filter((e) => e.unit_id !== null)).toHaveLength(1);

    // Recibo y auditoría.
    const receipt = await adminClient
      .from('receipts')
      .select('folio, amount_cents, metadata, payment_id')
      .eq('id', receiptA101)
      .single();
    expect(receipt.data).toMatchObject({ payment_id: paymentA101, amount_cents: 30_300 });
    expect((receipt.data as { metadata: Record<string, unknown> }).metadata).toMatchObject({
      amount_applied_cents: 30_300,
      fee_cents: 758,
      fee_payer: 'community',
    });
    const audit = await adminClient
      .from('audit_log')
      .select('action, entity_id')
      .eq('community_id', communityId)
      .eq('action', 'payment.succeeded');
    expect((audit.data ?? []).length).toBeGreaterThanOrEqual(1);
  });

  it('rechaza monto distinto al del intento y aplica el pago correcto', async () => {
    const created = await createIntent({
      client: adminClient,
      unitId: unitIds['A-102'] as string,
      amountCents: 20_200,
      method: 'yappy',
      providerRef: 'mock_pi_a102',
      key: 'intent:us3-a102',
    });
    intentA102 = created.intentId;

    const mismatch = await adminClient.rpc('apply_payment', {
      p_community_id: communityId,
      p_intent_id: intentA102,
      p_unit_id: null,
      p_provider: 'mock',
      p_method: 'yappy',
      p_provider_ref: 'mock_pi_a102',
      p_amount_cents: 19_000,
      p_idempotency_key: 'psp:mock:evt_us3_mismatch',
      p_paid_at: '2026-01-12T16:00:00.000Z',
    });
    expect(mismatch.error?.message).toMatch(/AMOUNT_MISMATCH/i);

    const applied = await adminClient.rpc('apply_payment', {
      p_community_id: communityId,
      p_intent_id: intentA102,
      p_unit_id: null,
      p_provider: 'mock',
      p_method: 'yappy',
      p_provider_ref: 'mock_pi_a102',
      p_amount_cents: 20_200,
      p_idempotency_key: 'psp:mock:evt_us3_2',
      p_paid_at: '2026-01-12T16:00:00.000Z',
    });
    expect(applied.error).toBeNull();
    const summary = applied.data as { payment_id: string; fee_cents: number; net_cents: number };
    expect(summary).toMatchObject({ fee_cents: 505, net_cents: 19_695 });
    paymentA102 = summary.payment_id;
  });

  it('aplica pagos FIFO: parcial, segundo cargo y saldo a favor por exceso', async () => {
    await issuePeriod('2026-02', 50_000);
    const febCharges = await adminClient
      .from('charges')
      .select('id, unit_id, description')
      .eq('community_id', communityId)
      .eq('description', 'Cuota ordinaria 2026-02');
    for (const charge of (febCharges.data ?? []) as Array<{
      id: string;
      unit_id: string;
      description: string;
    }>) {
      const code = UNITS.find((unit) => unitIds[unit.code] === charge.unit_id)?.code;
      if (code) chargeIds[`${code}:2026-02`] = charge.id;
    }

    // B-101 debe 2026-01 (40 400) + 2026-02 (20 200). Pago manual en efectivo de 50 000.
    const first = await adminClient.rpc('apply_payment', {
      p_community_id: communityId,
      p_intent_id: null,
      p_unit_id: unitIds['B-101'],
      p_provider: 'manual',
      p_method: 'cash',
      p_provider_ref: 'manual-B101-1',
      p_amount_cents: 50_000,
      p_idempotency_key: 'manual:us3-b101-1',
      p_paid_at: '2026-02-05T15:00:00.000Z',
    });
    expect(first.error).toBeNull();
    const firstData = first.data as {
      allocations: Array<{ charge_id: string; amount_cents: number; folio: string; description: string }>;
      credit_cents: number;
      fee_cents: number;
      receipt_folio: string;
    };
    expect(firstData.fee_cents).toBe(0);
    expect(firstData.credit_cents).toBe(0);
    expect(firstData.allocations).toEqual([
      { charge_id: chargeIds['B-101:2026-01'], amount_cents: 40_400, folio: expect.any(String), description: expect.any(String) },
      { charge_id: chargeIds['B-101:2026-02'], amount_cents: 9_600, folio: expect.any(String), description: expect.any(String) },
    ]);
    expect(firstData.receipt_folio).toMatch(/^REC-202602-\d{5}$/);

    const charges = await adminClient
      .from('charges')
      .select('id, status')
      .in('id', [chargeIds['B-101:2026-01'], chargeIds['B-101:2026-02']]);
    const statusByCharge = Object.fromEntries(
      ((charges.data ?? []) as Array<{ id: string; status: string }>).map((row) => [row.id, row.status]),
    );
    expect(statusByCharge[chargeIds['B-101:2026-01'] as string]).toBe('paid');
    expect(statusByCharge[chargeIds['B-101:2026-02'] as string]).toBe('partial');

    // Segundo pago de 20 000: completa 2026-02 (10 600) y deja 9 400 a favor.
    const second = await adminClient.rpc('apply_payment', {
      p_community_id: communityId,
      p_intent_id: null,
      p_unit_id: unitIds['B-101'],
      p_provider: 'manual',
      p_method: 'transfer',
      p_provider_ref: 'manual-B101-2',
      p_amount_cents: 20_000,
      p_idempotency_key: 'manual:us3-b101-2',
      p_paid_at: '2026-02-06T15:00:00.000Z',
    });
    expect(second.error).toBeNull();
    const secondData = second.data as {
      allocations: Array<{ charge_id: string; amount_cents: number; folio: string; description: string }>;
      credit_cents: number;
      unit_balance_cents: number;
    };
    expect(secondData.allocations).toEqual([
      { charge_id: chargeIds['B-101:2026-02'], amount_cents: 10_600, folio: expect.any(String), description: expect.any(String) },
    ]);
    expect(secondData.credit_cents).toBe(9_400);
    expect(secondData.unit_balance_cents).toBe(-9_400);

    const view = await adminClient
      .from('unit_balances')
      .select('balance_cents')
      .eq('community_id', communityId)
      .eq('unit_id', unitIds['B-101'] as string)
      .single();
    expect(Number((view.data as { balance_cents: number }).balance_cents)).toBe(-9_400);

    // Un usuario ajeno no puede registrar pagos manuales.
    const forbidden = await outsiderClient.rpc('apply_payment', {
      p_community_id: communityId,
      p_intent_id: null,
      p_unit_id: unitIds['B-102'],
      p_provider: 'manual',
      p_method: 'cash',
      p_provider_ref: 'manual-x',
      p_amount_cents: 100,
      p_idempotency_key: 'manual:outsider',
      p_paid_at: null,
    });
    expect(forbidden.error?.message).toMatch(/FORBIDDEN/i);
  });

  it('reembolsa con asiento de reversión y reabre el cargo', async () => {
    const forbidden = await ownerClient.rpc('refund_payment', {
      p_payment_id: paymentA101,
      p_reason: 'no permitido',
      p_refund_ref: null,
    });
    expect(forbidden.error?.message).toMatch(/FORBIDDEN/i);

    const refund = await adminClient.rpc('refund_payment', {
      p_payment_id: paymentA101,
      p_reason: 'Pago duplicado del residente',
      p_refund_ref: 'mock_rf_a101',
    });
    expect(refund.error).toBeNull();
    expect(refund.data).toMatchObject({ payment_id: paymentA101, status: 'refunded', refund_ref: 'mock_rf_a101' });

    const payment = await adminClient
      .from('payments')
      .select('status')
      .eq('id', paymentA101)
      .single();
    expect(payment.data).toEqual({ status: 'refunded' });

    const charge = await adminClient
      .from('charges')
      .select('status')
      .eq('id', chargeIds['A-101:2026-01'] as string)
      .single();
    expect(charge.data).toEqual({ status: 'open' });

    // A-101: 2026-01 reabierto (30 300) + 2026-02 (15 150) = 45 450.
    const view = await adminClient
      .from('unit_balances')
      .select('balance_cents')
      .eq('community_id', communityId)
      .eq('unit_id', unitIds['A-101'] as string)
      .single();
    expect(Number((view.data as { balance_cents: number }).balance_cents)).toBe(45_450);

    // Reversión: débito cartera 30 300 // crédito banco 29 542 + comisión 758.
    const reversal = await adminClient
      .from('ledger_transactions')
      .select('id, kind, entries:ledger_entries(debit_cents, credit_cents)')
      .eq('community_id', communityId)
      .eq('kind', 'credit_note');
    const rows = (reversal.data ?? []) as unknown as Array<{
      entries: Array<{ debit_cents: number; credit_cents: number }>;
    }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.entries.reduce((sum, e) => sum + Number(e.debit_cents), 0)).toBe(30_300);
    expect(rows[0]?.entries.reduce((sum, e) => sum + Number(e.credit_cents), 0)).toBe(30_300);

    const again = await adminClient.rpc('refund_payment', {
      p_payment_id: paymentA101,
      p_reason: 'repetido',
      p_refund_ref: null,
    });
    expect(again.error?.message).toMatch(/CONFLICT/i);

    // Estado de cuenta de A-101 derivado del libro mayor: cierra en 45 450.
    const statement = await loadUnitStatement(
      ownerClient,
      unitIds['A-101'] as string,
      '2020-01-01',
      '2030-12-31',
      communityId,
    );
    expect(statement?.closingBalanceCents).toBe(45_450);
    expect(statement?.lines.some((line) => line.kind === 'payment')).toBe(true);
    expect(statement?.lines.some((line) => line.kind === 'credit_note')).toBe(true);
  });

  it('importa extracto bancario, concilia contra el pago y respeta RLS', async () => {
    // Pago de A-102 (20 200 − comisión 505 = 19 695 netos al banco).
    const imported = await adminClient.rpc('import_bank_statement', {
      p_community_id: communityId,
      p_file_name: 'extracto-2026-01.csv',
      p_rows: [
        { date: '2026-01-13', description: 'DEPOSITO YAPPY A-102', amount_cents: 19_695, reference: 'mock_pi_a102' },
        { date: '2026-01-13', description: 'COMISION BANCO', amount_cents: -250, reference: '' },
      ],
    });
    expect(imported.error).toBeNull();
    const statement = imported.data as {
      statement_id: string;
      rows_imported: number;
      transactions: Array<{ id: string; amount_cents: number }>;
    };
    expect(statement.rows_imported).toBe(2);
    const creditTx = statement.transactions.find((tx) => tx.amount_cents === 19_695);
    expect(creditTx).toBeTruthy();

    const confirmed = await adminClient.rpc('confirm_reconciliation', {
      p_community_id: communityId,
      p_bank_transaction_id: creditTx?.id,
      p_payment_id: paymentA102,
    });
    expect(confirmed.error).toBeNull();
    expect(confirmed.data).toMatchObject({ payment_id: paymentA102, status: 'confirmed' });

    const repeated = await adminClient.rpc('confirm_reconciliation', {
      p_community_id: communityId,
      p_bank_transaction_id: creditTx?.id,
      p_payment_id: paymentA102,
    });
    expect(repeated.error?.message).toMatch(/CONFLICT/i);

    // Un movimiento cuyo monto no coincide con el neto no se puede confirmar.
    const debitTx = statement.transactions.find((tx) => tx.amount_cents === -250);
    const mismatch = await adminClient.rpc('confirm_reconciliation', {
      p_community_id: communityId,
      p_bank_transaction_id: debitTx?.id,
      p_payment_id: paymentA102,
    });
    expect(mismatch.error?.message).toMatch(/no coincide/i);

    // La propietaria no puede conciliar ni ver movimientos bancarios.
    const forbidden = await ownerClient.rpc('confirm_reconciliation', {
      p_community_id: communityId,
      p_bank_transaction_id: creditTx?.id,
      p_payment_id: paymentA102,
    });
    expect(forbidden.error?.message).toMatch(/FORBIDDEN/i);
    const bankView = await ownerClient.from('bank_transactions').select('id');
    expect(bankView.data).toEqual([]);

    // RLS: la propietaria solo ve pagos, intentos y recibos de su unidad.
    const ownerPayments = await ownerClient
      .from('payments')
      .select('unit_id, status')
      .eq('community_id', communityId);
    const ownerPaymentRows = (ownerPayments.data ?? []) as Array<{ unit_id: string }>;
    expect(ownerPaymentRows.length).toBeGreaterThan(0);
    expect(new Set(ownerPaymentRows.map((row) => row.unit_id))).toEqual(new Set([unitIds['A-101']]));

    const ownerIntents = await ownerClient
      .from('payment_intents')
      .select('unit_id')
      .eq('community_id', communityId);
    const ownerIntentRows = (ownerIntents.data ?? []) as Array<{ unit_id: string }>;
    expect(new Set(ownerIntentRows.map((row) => row.unit_id))).toEqual(new Set([unitIds['A-101']]));

    const ownerReceipts = await ownerClient.from('receipts').select('unit_id').eq('community_id', communityId);
    expect((ownerReceipts.data ?? []).length).toBe(1);

    const ownerEvents = await ownerClient.from('psp_events').select('id');
    expect(ownerEvents.data).toEqual([]);

    // Ajeno: nada de nada.
    for (const table of ['payments', 'payment_intents', 'receipts', 'payment_allocations', 'psp_events']) {
      const result = await outsiderClient.from(table).select('id').eq('community_id', communityId);
      expect(result.data, table).toEqual([]);
    }

    // El libro mayor sigue cuadrado en toda la comunidad.
    const allEntries = await adminClient
      .from('ledger_entries')
      .select('debit_cents, credit_cents')
      .eq('community_id', communityId);
    const rowsAll = (allEntries.data ?? []) as Array<{ debit_cents: number; credit_cents: number }>;
    const totalDebits = rowsAll.reduce((sum, row) => sum + Number(row.debit_cents), 0);
    const totalCredits = rowsAll.reduce((sum, row) => sum + Number(row.credit_cents), 0);
    expect(totalDebits).toBe(totalCredits);
  });
});
