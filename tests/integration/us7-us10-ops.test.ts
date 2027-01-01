import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { beforeAll, describe, expect, it } from 'vitest';
import { issueCreditNote, issueInvoiceForCharge, syncFiscalInvoiceStatus } from '@/lib/fiscal/invoices';
import { createAnnouncement } from '@/lib/ops/announcements';
import { runTicketSurveySweep } from '@/lib/ops/tickets';
import { renderInvoicePdf } from '@/lib/pdf/invoice-pdf';
import { satisfactionKpi } from '@/modules/ops/pqrs';
import type { PacProvider } from '@/modules/fiscal/pac';

/**
 * Integración P2 (US7–US10) contra Supabase local: PQRS con SLA/eventos/
 * encuesta, reservas con reglas + cargo + pago + cancelación (devolución y
 * anulación), comunicados con acuse por torre y notificaciones, eventos con
 * RSVP, facturación electrónica con PAC (autorización, rechazo reintentable,
 * nota de crédito, pago) y RLS por community_id.
 */

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey =
  process.env.SUPABASE_ANON_KEY ??
  process.env.SUPABASE_PUBLISHABLE_KEY ??
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY;

const enabled = process.env.RUN_INTEGRATION === '1' && Boolean(url && anonKey && serviceKey);
const describeIf = enabled ? describe : describe.skip;

const PASSWORD = 'NoovaPH-us7-2026!';
const suffix = Date.now().toString(36);
const emails = {
  admin: `us7-admin-${suffix}@test.noova.local`,
  owner: `us7-owner-${suffix}@test.noova.local`,
  outsider: `us7-outsider-${suffix}@test.noova.local`,
};

function panamaToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Panama',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function shiftDate(daysAhead: number, base = panamaToday()): string {
  const date = new Date(`${base}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + daysAhead);
  return date.toISOString().slice(0, 10);
}

describeIf('US7–US10 — PQRS, reservas, comunicados/eventos y facturación electrónica', () => {
  let service: SupabaseClient;
  let adminClient: SupabaseClient;
  let ownerClient: SupabaseClient;
  let outsiderClient: SupabaseClient;
  let communityId = '';
  let adminPersonId = '';
  let ownerPersonId = '';
  let unitId = '';
  let amenityId = '';
  let billingChargeId = '';
  let ticketHighId = '';
  let ticketNormalId = '';

  async function createUser(email: string): Promise<string> {
    const { data, error } = await service.auth.admin.createUser({
      email,
      password: PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: 'Usuario US7' },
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
    service = createClient(url as string, serviceKey as string, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const adminUserId = await createUser(emails.admin);
    const ownerUserId = await createUser(emails.owner);
    await createUser(emails.outsider);
    adminClient = await signIn(emails.admin);
    ownerClient = await signIn(emails.owner);
    outsiderClient = await signIn(emails.outsider);

    const created = await adminClient.rpc('create_community_for_current_user', {
      p_name: `PH US7 ${suffix}`,
      p_contact_name: 'Admin US7',
      p_province: 'Panamá',
      p_currency: 'USD',
      p_due_day: 10,
      p_late_fee_bps: 0,
      p_reserve_rate_bps: 100,
    });
    if (created.error) throw new Error(created.error.message);
    communityId = created.data as string;

    // La RPC crea la persona del admin (org_admin) si no existe.
    const adminPerson = await service.from('people').select('id').eq('auth_user_id', adminUserId).single();
    if (adminPerson.error) throw new Error(adminPerson.error.message);
    adminPersonId = (adminPerson.data as { id: string }).id;

    const imported = await adminClient.rpc('import_community_rows', {
      p_community_id: communityId,
      p_rows: [
        { tower: 'Torre A', code: 'A-101', area_m2: 90, coefficient_bps: 10_000, owner_name: null, owner_email: null, owner_phone: null },
      ],
      p_tolerance_bps: 0,
    });
    if (imported.error) throw new Error(imported.error.message);
    const units = await service.from('units').select('id, code').eq('community_id', communityId);
    unitId = ((units.data ?? []) as Array<{ id: string; code: string }>)[0]!.id;

    const ownerPerson = await service
      .from('people')
      .insert({
        auth_user_id: ownerUserId,
        full_name: 'Ana Propietaria',
        email: emails.owner,
        phone_e164: '+50760005555',
        whatsapp_opt_in_at: new Date().toISOString(),
      })
      .select('id')
      .single();
    if (ownerPerson.error) throw new Error(ownerPerson.error.message);
    ownerPersonId = (ownerPerson.data as { id: string }).id;
    await service.from('memberships').insert({
      community_id: communityId,
      person_id: ownerPersonId,
      role: 'owner',
      status: 'active',
    });
    await service.from('unit_relations').insert({
      community_id: communityId,
      unit_id: unitId,
      person_id: ownerPersonId,
      kind: 'owner',
    });

    const amenity = await service
      .from('amenities')
      .select('id')
      .eq('community_id', communityId)
      .eq('name', 'Salón de eventos')
      .single();
    amenityId = (amenity.data as { id: string }).id;

    // Facturación 2026-01: 100 000 ordinarios + 1 000 de fondo = 101 000 (vencida).
    const period = await adminClient.rpc('create_billing_period', {
      p_community_id: communityId,
      p_period: '2026-01',
    });
    if (period.error) throw new Error(period.error.message);
    const issued = await adminClient.rpc('issue_billing_period', {
      p_community_id: communityId,
      p_period_id: period.data as string,
      p_ordinary_total_cents: 100_000,
      p_reserve_total_cents: 1_000,
      p_lines: [{ unit_id: unitId, ordinary_cents: 100_000, reserve_cents: 1_000 }],
      p_idempotency_key: 'us7:2026-01',
    });
    if (issued.error) throw new Error(issued.error.message);
    const charge = await service
      .from('charges')
      .select('id')
      .eq('community_id', communityId)
      .eq('unit_id', unitId)
      .order('created_at', { ascending: true })
      .limit(1)
      .single();
    billingChargeId = (charge.data as { id: string }).id;
  });

  it('PQRS: prioridad sugerida, SLA, transiciones, notificación, encuesta a las 24 h y KPI', async () => {
    const first = await ownerClient.rpc('create_ticket', {
      p_community_id: communityId,
      p_unit_id: null,
      p_person_id: null,
      p_category: 'plomería',
      p_description: 'Fuga de agua en el baño',
      p_media_url: null,
      p_priority: null,
    });
    expect(first.error).toBeNull();
    expect(first.data).toMatchObject({ status: 'open', priority: 'high', category: 'plomería' });
    expect((first.data as { folio: string }).folio).toMatch(/^PQRS-\d{6}-\d{5}$/);
    ticketHighId = (first.data as { ticket_id: string }).ticket_id;

    const second = await ownerClient.rpc('create_ticket', {
      p_community_id: communityId,
      p_unit_id: null,
      p_person_id: null,
      p_category: 'aseo',
      p_description: 'Basura acumulada en el pasillo',
      p_media_url: null,
      p_priority: null,
    });
    expect(second.error).toBeNull();
    expect(second.data).toMatchObject({ priority: 'normal' });
    ticketNormalId = (second.data as { ticket_id: string }).ticket_id;
    const highSla = Date.parse((first.data as { sla_due_at: string }).sla_due_at);
    const normalSla = Date.parse((second.data as { sla_due_at: string }).sla_due_at);
    expect(highSla).toBeLessThan(normalSla);

    const ownerTickets = await ownerClient.from('tickets').select('id').eq('community_id', communityId);
    expect((ownerTickets.data ?? []).length).toBe(2);
    const outsiderTickets = await outsiderClient.from('tickets').select('id').eq('community_id', communityId);
    expect(outsiderTickets.data ?? []).toEqual([]);
    const outsiderCreate = await outsiderClient.rpc('create_ticket', {
      p_community_id: communityId,
      p_unit_id: null,
      p_person_id: null,
      p_category: 'general',
      p_description: 'No debería poder crear',
      p_media_url: null,
      p_priority: null,
    });
    expect(outsiderCreate.error?.message).toMatch(/FORBIDDEN/i);

    // Evento de creación y visibilidad del historial.
    const created = await ownerClient
      .from('ticket_events')
      .select('kind, to_status')
      .eq('ticket_id', ticketHighId);
    expect(created.data).toEqual([{ kind: 'created', to_status: 'open' }]);

    // Un propietario no gestiona estados; admin sí, y notifica al residente.
    const ownerChange = await ownerClient.rpc('ticket_change_status', {
      p_ticket_id: ticketHighId,
      p_status: 'in_progress',
      p_note: 'No permitido',
      p_assign_to_me: true,
    });
    expect(ownerChange.error?.message).toMatch(/FORBIDDEN/i);

    const inProgress = await adminClient.rpc('ticket_change_status', {
      p_ticket_id: ticketHighId,
      p_status: 'in_progress',
      p_note: 'Asignado a plomería',
      p_assign_to_me: true,
    });
    expect(inProgress.error).toBeNull();
    expect(inProgress.data).toMatchObject({ status: 'in_progress', assigned_to_person_id: adminPersonId });
    const notifications = await service
      .from('notifications')
      .select('kind, channel, status, person_id')
      .eq('community_id', communityId)
      .eq('kind', 'ticket_status');
    expect(notifications.data?.length).toBeGreaterThanOrEqual(1);
    expect(notifications.data?.[0]).toMatchObject({ channel: 'pwa', status: 'sent', person_id: ownerPersonId });

    const invalid = await adminClient.rpc('ticket_change_status', {
      p_ticket_id: ticketNormalId,
      p_status: 'closed',
      p_note: null,
      p_assign_to_me: true,
    });
    expect(invalid.error?.message).toMatch(/CONFLICT/i);

    const resolved = await adminClient.rpc('ticket_change_status', {
      p_ticket_id: ticketHighId,
      p_status: 'resolved',
      p_note: 'Fuga reparada',
      p_assign_to_me: true,
    });
    expect(resolved.data).toMatchObject({ status: 'resolved' });
    expect((resolved.data as { resolved_at: string | null }).resolved_at).toBeTruthy();
    const closed = await adminClient.rpc('ticket_change_status', {
      p_ticket_id: ticketHighId,
      p_status: 'closed',
      p_note: 'Conforme el residente',
      p_assign_to_me: true,
    });
    expect(closed.data).toMatchObject({ status: 'closed' });
    expect((closed.data as { closed_at: string | null }).closed_at).toBeTruthy();

    // Encuesta: antes de enviarse no se puede responder.
    const tooEarly = await ownerClient.rpc('submit_ticket_survey', {
      p_ticket_id: ticketHighId,
      p_score: 5,
      p_comment: null,
    });
    expect(tooEarly.error?.message).toMatch(/CONFLICT/i);

    // Barrido con reloj a +26 h: envía la encuesta de los tickets cerrados hace ≥ 24 h.
    const sweep = await runTicketSurveySweep(service, new Date(Date.now() + 26 * 3_600_000));
    expect(sweep.ticketIds).toContain(ticketHighId);
    expect(sweep.sent).toBeGreaterThanOrEqual(1);
    const swept = await service
      .from('tickets')
      .select('survey_sent_at')
      .eq('id', ticketHighId)
      .single();
    expect((swept.data as { survey_sent_at: string | null }).survey_sent_at).toBeTruthy();
    const surveyNotification = await service
      .from('notifications')
      .select('id')
      .eq('community_id', communityId)
      .eq('kind', 'ticket_survey')
      .eq('entity_id', ticketHighId);
    expect((surveyNotification.data ?? []).length).toBe(1);
    // Segundo barrido: no reenvía (idempotente).
    const sweepAgain = await runTicketSurveySweep(service, new Date(Date.now() + 27 * 3_600_000));
    expect(sweepAgain.ticketIds).not.toContain(ticketHighId);

    const outsiderSurvey = await outsiderClient.rpc('submit_ticket_survey', {
      p_ticket_id: ticketHighId,
      p_score: 1,
      p_comment: 'no debería',
    });
    expect(outsiderSurvey.error?.message).toMatch(/FORBIDDEN/i);
    const survey = await ownerClient.rpc('submit_ticket_survey', {
      p_ticket_id: ticketHighId,
      p_score: 5,
      p_comment: 'Excelente atención',
    });
    expect(survey.error).toBeNull();
    expect(survey.data).toMatchObject({ ticket_id: ticketHighId, score: 5 });
    const duplicateSurvey = await ownerClient.rpc('submit_ticket_survey', {
      p_ticket_id: ticketHighId,
      p_score: 4,
      p_comment: null,
    });
    expect(duplicateSurvey.error?.message).toMatch(/CONFLICT/i);

    const scored = await service
      .from('tickets')
      .select('id, survey_score, survey_comment')
      .eq('community_id', communityId)
      .not('survey_score', 'is', null);
    const rows = (scored.data ?? []) as Array<{ survey_score: number }>;
    expect(rows.map((row) => row.survey_score)).toEqual([5]);
    expect(satisfactionKpi(rows.map((row) => row.survey_score))).toEqual({
      responses: 1,
      averageHundredths: 500,
    });
  });

  it('reservas: morosidad, tarifa con cargo en el libro mayor, pago, confirmación y cancelación', async () => {
    const future = shiftDate(5);
    const future2 = shiftDate(6);
    const future3 = shiftDate(7);

    // Con cargos vencidos (101 000 del período 2026-01) no se puede reservar.
    const blocked = await ownerClient.rpc('book_reservation', {
      p_community_id: communityId,
      p_amenity_id: amenityId,
      p_unit_id: null,
      p_date: future,
      p_start_time: '18:00',
      p_end_time: '20:00',
      p_person_id: null,
    });
    expect(blocked.error?.message).toMatch(/cargos vencidos/i);

    // El admin configura tarifa de 50.00 y reglas del área (RLS de escritura staff).
    const updatedAmenity = await adminClient
      .from('amenities')
      .update({ fee_cents: 5_000, advance_hours: 0, cancellation_hours: 24, max_hours: 4 })
      .eq('id', amenityId)
      .eq('community_id', communityId)
      .select('id')
      .single();
    expect(updatedAmenity.error).toBeNull();
    const ownerAmenityEdit = await ownerClient
      .from('amenities')
      .update({ fee_cents: 0 })
      .eq('id', amenityId)
      .select('id');
    expect((ownerAmenityEdit.data ?? []).length).toBe(0);

    // La propietaria paga su cuota (101 000) → deja de estar morosa.
    const paidDues = await adminClient.rpc('apply_payment', {
      p_community_id: communityId,
      p_intent_id: null,
      p_unit_id: unitId,
      p_provider: 'manual',
      p_method: 'cash',
      p_provider_ref: 'manual-us7-dues',
      p_amount_cents: 101_000,
      p_idempotency_key: 'manual:us7:dues',
      p_paid_at: null,
    });
    expect(paidDues.error).toBeNull();

    // Sin unidad y con tarifa → error de validación (el admin no tiene unidad).
    const noUnit = await adminClient.rpc('book_reservation', {
      p_community_id: communityId,
      p_amenity_id: amenityId,
      p_unit_id: null,
      p_date: future3,
      p_start_time: '08:00',
      p_end_time: '10:00',
      p_person_id: null,
    });
    expect(noUnit.error?.message).toMatch(/unidad/i);

    // Validaciones de reglas.
    const outOfHours = await ownerClient.rpc('book_reservation', {
      p_community_id: communityId,
      p_amenity_id: amenityId,
      p_unit_id: null,
      p_date: future,
      p_start_time: '21:00',
      p_end_time: '23:00',
      p_person_id: null,
    });
    expect(outOfHours.error?.message).toMatch(/horario/i);
    const tooLong = await ownerClient.rpc('book_reservation', {
      p_community_id: communityId,
      p_amenity_id: amenityId,
      p_unit_id: null,
      p_date: future,
      p_start_time: '08:00',
      p_end_time: '14:00',
      p_person_id: null,
    });
    expect(tooLong.error?.message).toMatch(/máximo/i);
    const past = await ownerClient.rpc('book_reservation', {
      p_community_id: communityId,
      p_amenity_id: amenityId,
      p_unit_id: null,
      p_date: shiftDate(-1),
      p_start_time: '10:00',
      p_end_time: '12:00',
      p_person_id: null,
    });
    expect(past.error?.message).toMatch(/pasado/i);

    // Anticipación mínima configurable.
    await adminClient.from('amenities').update({ advance_hours: 240 }).eq('id', amenityId);
    const noAdvance = await ownerClient.rpc('book_reservation', {
      p_community_id: communityId,
      p_amenity_id: amenityId,
      p_unit_id: null,
      p_date: future,
      p_start_time: '18:00',
      p_end_time: '20:00',
      p_person_id: null,
    });
    expect(noAdvance.error?.message).toMatch(/anticipaci/i);
    await adminClient.from('amenities').update({ advance_hours: 0 }).eq('id', amenityId);

    // Reserva con tarifa: queda pendiente de pago con cargo en el libro mayor.
    const booked = await ownerClient.rpc('book_reservation', {
      p_community_id: communityId,
      p_amenity_id: amenityId,
      p_unit_id: null,
      p_date: future,
      p_start_time: '18:00',
      p_end_time: '20:00',
      p_person_id: null,
    });
    expect(booked.error).toBeNull();
    expect(booked.data).toMatchObject({ status: 'pending_payment', total_cents: 5_000 });
    const reservationId = (booked.data as { reservation_id: string }).reservation_id;
    const chargeId = (booked.data as { charge_id: string }).charge_id;
    expect(chargeId).toBeTruthy();

    const chargeRow = await service
      .from('charges')
      .select('id, kind, amount_cents, status, source_key, due_date')
      .eq('id', chargeId)
      .single();
    expect(chargeRow.data).toMatchObject({
      kind: 'service',
      amount_cents: 5_000,
      status: 'open',
      source_key: `reservation:${reservationId}`,
    });
    const chargeEntries = await service
      .from('ledger_entries')
      .select('debit_cents, credit_cents, unit_id, ledger_accounts(code)')
      .eq('transaction_id', (
        await service
          .from('ledger_transactions')
          .select('id')
          .eq('community_id', communityId)
          .eq('idempotency_key', `reservation_charge:${reservationId}`)
          .single()
      ).data!.id);
    const parsedChargeEntries = (chargeEntries.data ?? []) as unknown as Array<{
      debit_cents: number | string;
      credit_cents: number | string;
      unit_id: string | null;
      ledger_accounts: { code: string };
    }>;
    expect(parsedChargeEntries).toHaveLength(2);
    expect(parsedChargeEntries.find((entry) => entry.ledger_accounts.code === '1100')).toMatchObject({
      debit_cents: 5000,
      unit_id: unitId,
    });
    expect(parsedChargeEntries.find((entry) => entry.ledger_accounts.code === '4400')).toMatchObject({
      credit_cents: 5000,
    });

    // Solape: mismo horario no disponible.
    const overlap = await ownerClient.rpc('book_reservation', {
      p_community_id: communityId,
      p_amenity_id: amenityId,
      p_unit_id: null,
      p_date: future,
      p_start_time: '19:00',
      p_end_time: '21:00',
      p_person_id: null,
    });
    expect(overlap.error?.message).toMatch(/no está disponible/i);

    // Pago del cargo de reserva → sync confirma la reserva.
    const payReservation = await adminClient.rpc('apply_payment', {
      p_community_id: communityId,
      p_intent_id: null,
      p_unit_id: unitId,
      p_provider: 'manual',
      p_method: 'cash',
      p_provider_ref: 'manual-us7-reservation',
      p_amount_cents: 5_000,
      p_idempotency_key: 'manual:us7:reservation',
      p_paid_at: null,
    });
    expect(payReservation.error).toBeNull();
    const stillPending = await service.from('reservations').select('status').eq('id', reservationId).single();
    expect(stillPending.data).toMatchObject({ status: 'pending_payment' });
    const synced = await adminClient.rpc('sync_reservation_payments', { p_community_id: communityId });
    expect(synced.error).toBeNull();
    expect(Number(synced.data)).toBe(1);
    const confirmed = await service
      .from('reservations')
      .select('status, confirmed_at')
      .eq('id', reservationId)
      .single();
    expect(confirmed.data).toMatchObject({ status: 'confirmed' });
    expect((confirmed.data as { confirmed_at: string | null }).confirmed_at).toBeTruthy();

    // Cancelación dentro del plazo: libera el espacio y deja saldo a favor (100 %).
    const cancelled = await ownerClient.rpc('cancel_reservation', { p_reservation_id: reservationId });
    expect(cancelled.error).toBeNull();
    expect(cancelled.data).toMatchObject({ status: 'cancelled', refund_cents: 5_000, charge_voided: false });
    const refundTxn = await service
      .from('ledger_transactions')
      .select('id, kind')
      .eq('community_id', communityId)
      .eq('idempotency_key', `reservation_refund:${reservationId}`)
      .single();
    expect(refundTxn.data).toMatchObject({ kind: 'credit_note' });
    const refundEntries = await service
      .from('ledger_entries')
      .select('debit_cents, credit_cents, ledger_accounts(code)')
      .eq('transaction_id', (refundTxn.data as { id: string }).id);
    const parsedRefund = (refundEntries.data ?? []) as unknown as Array<{
      debit_cents: number | string;
      credit_cents: number | string;
      ledger_accounts: { code: string };
    }>;
    expect(parsedRefund.find((entry) => entry.ledger_accounts.code === '4400')).toMatchObject({ debit_cents: 5000 });
    expect(parsedRefund.find((entry) => entry.ledger_accounts.code === '1100')).toMatchObject({ credit_cents: 5000 });

    // Reserva sin pagar → cancelar anula el cargo y revierte el asiento.
    const unpaid = await ownerClient.rpc('book_reservation', {
      p_community_id: communityId,
      p_amenity_id: amenityId,
      p_unit_id: null,
      p_date: future2,
      p_start_time: '10:00',
      p_end_time: '12:00',
      p_person_id: null,
    });
    expect(unpaid.error).toBeNull();
    const unpaidId = (unpaid.data as { reservation_id: string }).reservation_id;
    const unpaidChargeId = (unpaid.data as { charge_id: string }).charge_id;
    const cancelUnpaid = await ownerClient.rpc('cancel_reservation', { p_reservation_id: unpaidId });
    expect(cancelUnpaid.data).toMatchObject({ status: 'cancelled', refund_cents: 0, charge_voided: true });
    const voidedCharge = await service.from('charges').select('status').eq('id', unpaidChargeId).single();
    expect(voidedCharge.data).toMatchObject({ status: 'void' });
    const voidTxn = await service
      .from('ledger_transactions')
      .select('id')
      .eq('community_id', communityId)
      .eq('idempotency_key', `reservation_void:${unpaidId}`)
      .single();
    expect(voidTxn.error).toBeNull();

    // Fuera del plazo de cancelación (48 h configuradas vs. reserva a 3 días).
    await adminClient.from('amenities').update({ cancellation_hours: 200 }).eq('id', amenityId);
    const lateBook = await ownerClient.rpc('book_reservation', {
      p_community_id: communityId,
      p_amenity_id: amenityId,
      p_unit_id: null,
      p_date: future3,
      p_start_time: '14:00',
      p_end_time: '16:00',
      p_person_id: null,
    });
    expect(lateBook.error).toBeNull();
    const lateId = (lateBook.data as { reservation_id: string }).reservation_id;
    const lateCancel = await ownerClient.rpc('cancel_reservation', { p_reservation_id: lateId });
    expect(lateCancel.error?.message).toMatch(/plazo/i);
    await adminClient.from('amenities').update({ cancellation_hours: 24 }).eq('id', amenityId);

    // Aislamiento RLS.
    const outsiderRes = await outsiderClient.from('reservations').select('id').eq('community_id', communityId);
    expect(outsiderRes.data ?? []).toEqual([]);
    const ownerRes = await ownerClient.from('reservations').select('id').eq('community_id', communityId);
    expect((ownerRes.data ?? []).length).toBe(3);
    const ownerBookForOther = await ownerClient.rpc('book_reservation', {
      p_community_id: communityId,
      p_amenity_id: amenityId,
      p_unit_id: '00000000-0000-4000-8000-000000000000',
      p_date: future2,
      p_start_time: '18:00',
      p_end_time: '20:00',
      p_person_id: null,
    });
    expect(ownerBookForOther.error).not.toBeNull();
  });

  it('comunicados con acuse de lectura por torre, urgentes con notificación y eventos con RSVP', async () => {
    const normal = await createAnnouncement(service, {
      communityId,
      title: 'Corte de agua del jueves',
      body: 'El jueves de 9:00 a 12:00 se suspende el servicio de agua por mantenimiento.',
      priority: 'normal',
      createdByPersonId: adminPersonId,
    });
    expect(normal.status).toBe('published');
    const announcement = await service
      .from('announcements')
      .select('status, published_at, published_by_person_id, priority')
      .eq('id', normal.id)
      .single();
    expect(announcement.data).toMatchObject({
      status: 'published',
      published_by_person_id: adminPersonId,
      priority: 'normal',
    });

    const ownerView = await ownerClient
      .from('announcements')
      .select('id, title')
      .eq('community_id', communityId)
      .eq('status', 'published');
    expect((ownerView.data ?? []).some((row) => (row as { id: string }).id === normal.id)).toBe(true);
    const outsiderView = await outsiderClient.from('announcements').select('id').eq('community_id', communityId);
    expect(outsiderView.data ?? []).toEqual([]);

    const notif = await service
      .from('notifications')
      .select('channel, kind, status, person_id')
      .eq('community_id', communityId)
      .eq('entity_id', normal.id);
    const notifRows = ((notif.data ?? []) as Array<{ channel: string; kind: string; status: string; person_id: string }>).sort(
      (a, b) => a.channel.localeCompare(b.channel),
    );
    expect(notifRows).toEqual([
      { channel: 'push', kind: 'announcement', status: 'skipped', person_id: ownerPersonId },
      { channel: 'pwa', kind: 'announcement', status: 'sent', person_id: ownerPersonId },
    ]);

    const read = await ownerClient.rpc('mark_announcement_read', { p_announcement_id: normal.id });
    expect(read.data).toMatchObject({ announcement_id: normal.id, already_read: false });
    const readAgain = await ownerClient.rpc('mark_announcement_read', { p_announcement_id: normal.id });
    expect(readAgain.data).toMatchObject({ already_read: true });
    const outsiderRead = await outsiderClient.rpc('mark_announcement_read', { p_announcement_id: normal.id });
    expect(outsiderRead.error?.message).toMatch(/FORBIDDEN/i);

    const stats = await adminClient.rpc('announcement_read_stats', { p_announcement_id: normal.id });
    expect(stats.error).toBeNull();
    expect(stats.data).toMatchObject({
      total_units: 1,
      readers: 1,
      read_units: 1,
      read_pct_bps: 10_000,
    });
    expect((stats.data as { by_tower: Array<Record<string, unknown>> }).by_tower).toEqual([
      { tower: 'Torre A', units: 1, read_units: 1, pct_bps: 10_000 },
    ]);
    const ownerStats = await ownerClient.rpc('announcement_read_stats', { p_announcement_id: normal.id });
    expect(ownerStats.error?.message).toMatch(/FORBIDDEN/i);

    // Comunicado urgente: notificación PWA + WhatsApp despachada y registrada.
    const urgent = await createAnnouncement(service, {
      communityId,
      title: 'Urgente: fuga de gas en Torre A',
      body: 'Evacuar el área común y contactar administración de inmediato.',
      priority: 'urgent',
      createdByPersonId: adminPersonId,
    });
    expect(urgent.status).toBe('published');
    const urgentNotif = await service
      .from('notifications')
      .select('channel, status, kind')
      .eq('community_id', communityId)
      .eq('entity_id', urgent.id)
      .order('channel', { ascending: true });
    const channels = (urgentNotif.data ?? []) as Array<{ channel: string; status: string }>;
    expect(channels.map((row) => row.channel).sort()).toEqual(['push', 'pwa', 'whatsapp']);
    expect(channels.every((row) => ['sent', 'skipped', 'failed'].includes(row.status))).toBe(true);
    expect(channels.find((row) => row.channel === 'whatsapp')?.status).toBe('skipped');

    // Evento con RSVP.
    const startsAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const eventInsert = await adminClient
      .from('events')
      .insert({
        community_id: communityId,
        title: 'Asamblea extraordinaria',
        description: 'Aprobación del presupuesto 2027',
        location: 'Salón de eventos',
        starts_at: startsAt,
        status: 'published',
        created_by_person_id: adminPersonId,
      })
      .select('id')
      .single();
    expect(eventInsert.error).toBeNull();
    const eventId = (eventInsert.data as { id: string }).id;
    const ownerEvents = await ownerClient.from('events').select('id').eq('community_id', communityId);
    expect((ownerEvents.data ?? []).length).toBe(1);

    const go = await ownerClient.rpc('rsvp_event', { p_event_id: eventId, p_response: 'going' });
    expect(go.error).toBeNull();
    expect(go.data).toMatchObject({ event_id: eventId, response: 'going' });
    const changeRsvp = await ownerClient.rpc('rsvp_event', { p_event_id: eventId, p_response: 'not_going' });
    expect(changeRsvp.data).toMatchObject({ response: 'not_going' });
    const again = await ownerClient.rpc('rsvp_event', { p_event_id: eventId, p_response: 'going' });
    expect(again.data).toMatchObject({ response: 'going' });
    const rsvpRows = await adminClient
      .from('event_rsvps')
      .select('response, unit_id, event_id')
      .eq('event_id', eventId);
    expect(rsvpRows.data).toEqual([{ response: 'going', unit_id: unitId, event_id: eventId }]);
    const outsiderRsvp = await outsiderClient.rpc('rsvp_event', { p_event_id: eventId, p_response: 'going' });
    expect(outsiderRsvp.error?.message).toMatch(/FORBIDDEN/i);
    const outsiderRsvps = await outsiderClient.from('event_rsvps').select('id').eq('community_id', communityId);
    expect(outsiderRsvps.data ?? []).toEqual([]);
  });

  it('facturación electrónica: autorización, pago, rechazo reintentable, nota de crédito y RLS', async () => {
    // Configuración fiscal (RLS: solo admin escribe; el propietario ni siquiera lee).
    const saved = await adminClient.from('fiscal_settings').upsert(
      {
        community_id: communityId,
        ruc: '8-123-456',
        legal_name: `PH US7 ${suffix}`,
        itbms_bps: 0,
        enabled: true,
      },
      { onConflict: 'community_id' },
    );
    expect(saved.error).toBeNull();
    const ownerSettings = await ownerClient.from('fiscal_settings').select('community_id').eq('community_id', communityId);
    expect(ownerSettings.data ?? []).toEqual([]);
    const ownerWrite = await ownerClient.from('fiscal_settings').update({ ruc: '1-111-111' }).eq('community_id', communityId);
    expect(ownerWrite.error !== null || (ownerWrite.data ?? []).length === 0).toBe(true);

    // Factura del cargo de cuota (101.00): autorizada por el PAC simulado.
    const issued = await issueInvoiceForCharge(service, {
      communityId,
      chargeId: billingChargeId,
      actorPersonId: adminPersonId,
    });
    expect(issued.alreadyExisted).toBe(false);
    const invoice = issued.invoice;
    expect(invoice.status).toBe('authorized');
    expect(invoice.cufe).toMatch(/^FE-8-123-456-\d{8}-[0-9A-F]{12}$/);
    expect(invoice.invoice_number).toMatch(/^FE-\d{8}$/);
    expect(Number(invoice.total_cents)).toBe(101_000);
    expect(invoice.xml).toContain(`<CUFE>${invoice.cufe}</CUFE>`);
    expect(invoice.xml).toContain('<RUC>8-123-456</RUC>');
    expect(invoice.receptor_name).toBe('Ana Propietaria');

    // Idempotencia por cargo.
    const again = await issueInvoiceForCharge(service, {
      communityId,
      chargeId: billingChargeId,
      actorPersonId: adminPersonId,
    });
    expect(again.alreadyExisted).toBe(true);
    expect(again.invoice.id).toBe(invoice.id);

    // El cargo ya estaba pagado al emitir → la factura nace pagada y el sync no tiene nada pendiente.
    expect(invoice.paid_at).toBeTruthy();
    expect(await syncFiscalInvoiceStatus(service, communityId)).toBe(0);

    // Nota de crédito sobre la factura autorizada.
    const credit = await issueCreditNote(service, {
      communityId,
      invoiceId: invoice.id,
      reason: 'Ajuste de prueba',
      actorPersonId: adminPersonId,
    });
    expect(credit.alreadyExisted).toBe(false);
    expect(credit.invoice.doc_type).toBe('credit_note');
    expect(credit.invoice.status).toBe('authorized');
    expect(credit.invoice.parent_invoice_id).toBe(invoice.id);
    expect(credit.invoice.cufe).toBeTruthy();
    const creditAgain = await issueCreditNote(service, {
      communityId,
      invoiceId: invoice.id,
      reason: 'Ajuste de prueba',
      actorPersonId: adminPersonId,
    });
    expect(creditAgain.alreadyExisted).toBe(true);
    expect(creditAgain.invoice.id).toBe(credit.invoice.id);

    // Rechazo del PAC sobre un cargo nuevo y reintento sin duplicar la factura.
    const today = panamaToday();
    const manualCharge = await adminClient.rpc('create_manual_charges', {
      p_community_id: communityId,
      p_kind: 'fine',
      p_description: 'Cargo de prueba fiscal',
      p_due_date: today,
      p_total_cents: 1_000,
      p_lines: [{ unit_id: unitId, amount_cents: 1_000 }],
    });
    expect(manualCharge.error).toBeNull();
    const fineCharge = await service
      .from('charges')
      .select('id')
      .eq('community_id', communityId)
      .eq('kind', 'fine')
      .single();
    const fineChargeId = (fineCharge.data as { id: string }).id;

    const rejectingPac: PacProvider = {
      id: 'fake',
      emit: async () => ({
        status: 'rejected',
        cufe: null,
        xml: '<rFE/>',
        error: 'Rechazo simulado del PAC',
        raw: { code: 'REJECTED' },
      }),
    };
    const rejected = await issueInvoiceForCharge(service, {
      communityId,
      chargeId: fineChargeId,
      actorPersonId: adminPersonId,
      pac: rejectingPac,
    });
    expect(rejected.invoice.status).toBe('rejected');
    expect(rejected.invoice.error_message).toBe('Rechazo simulado del PAC');
    const retried = await issueInvoiceForCharge(service, {
      communityId,
      chargeId: fineChargeId,
      actorPersonId: adminPersonId,
    });
    expect(retried.alreadyExisted).toBe(false);
    expect(retried.invoice.id).toBe(rejected.invoice.id);
    expect(retried.invoice.invoice_number).toBe(rejected.invoice.invoice_number);
    expect(retried.invoice.status).toBe('authorized');
    expect(retried.invoice.cufe).toBeTruthy();
    const invoiceRows = await service
      .from('fiscal_invoices')
      .select('id')
      .eq('community_id', communityId)
      .eq('charge_id', fineChargeId)
      .eq('doc_type', 'invoice');
    expect((invoiceRows.data ?? []).length).toBe(1);

    // Auditoría de los eventos fiscales.
    const audit = await service
      .from('audit_log')
      .select('action')
      .eq('community_id', communityId)
      .in('action', [
        'fiscal.invoice_authorized',
        'fiscal.invoice_rejected',
        'fiscal.invoice_paid',
        'fiscal.credit_note_authorized',
      ]);
    const actions = new Set((audit.data ?? []).map((row) => (row as { action: string }).action));
    for (const expected of [
      'fiscal.invoice_authorized',
      'fiscal.invoice_rejected',
      'fiscal.invoice_paid',
      'fiscal.credit_note_authorized',
    ]) {
      expect(actions.has(expected)).toBe(true);
    }

    // RLS: el propietario ve las facturas de su unidad; el ajeno no ve nada.
    const ownerInvoices = await ownerClient
      .from('fiscal_invoices')
      .select('id, charge_id')
      .eq('community_id', communityId);
    expect((ownerInvoices.data ?? []).length).toBeGreaterThanOrEqual(2);
    const outsiderInvoices = await outsiderClient
      .from('fiscal_invoices')
      .select('id')
      .eq('community_id', communityId);
    expect(outsiderInvoices.data ?? []).toEqual([]);

    // PDF de la factura (PDFKit) con encabezado %PDF.
    const pdf = await renderInvoicePdf({
      invoiceNumber: invoice.invoice_number,
      docType: 'invoice',
      status: invoice.status,
      cufe: invoice.cufe,
      issueDate: invoice.issued_at.slice(0, 10),
      authorizedAt: invoice.authorized_at,
      paidAt: invoice.paid_at,
      currency: invoice.currency,
      subtotalCents: Number(invoice.subtotal_cents),
      taxCents: Number(invoice.tax_cents),
      totalCents: Number(invoice.total_cents),
      issuer: { ruc: '8-123-456', legalName: `PH US7 ${suffix}` },
      receptorName: invoice.receptor_name,
      receptorDoc: invoice.receptor_doc,
      receptorEmail: invoice.receptor_email,
      description: 'Cuota ordinaria 2026-01',
    });
    expect(pdf.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(800);
  });
});
