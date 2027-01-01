import { describe, expect, it } from 'vitest';
import {
  buildInvoiceXml,
  escapeXml,
  invoiceTotals,
  isValidRuc,
  mockCufe,
} from '@/modules/fiscal/fiscal';
import {
  computeReadStats,
  formatPctBps,
  rsvpSummary,
  toBps,
} from '@/modules/ops/announcements';
import {
  SLA_HOURS,
  TICKET_STATUSES,
  isTicketClosedForSurvey,
  isValidTicketTransition,
  satisfactionKpi,
  slaDueAt,
  slaHoursForPriority,
  suggestTicketPriority,
} from '@/modules/ops/pqrs';
import {
  addHoursToTime,
  buildDaySlots,
  daysBetween,
  minutesToTime,
  panamaNowParts,
  quoteCancellation,
  timeToMinutes,
  validateBooking,
  type AmenityRules,
} from '@/modules/ops/reservations';

const RULES: AmenityRules = {
  openHour: 8,
  closeHour: 22,
  maxHours: 4,
  advanceHours: 24,
  feeCents: 5_000,
  cancellationHours: 24,
  refundPolicy: 'credit',
  refundPctBps: 10_000,
};

const BASE_BOOKING = {
  date: '2026-12-31',
  startTime: '18:00',
  endTime: '20:00',
  rules: RULES,
  today: '2026-12-30',
  nowMinutes: 10 * 60,
  hasOverdue: false,
  hasUnit: true,
  existing: [] as Array<{ startTime: string; endTime: string }>,
};

describe('ops — PQRS', () => {
  it('sugiere prioridad por categoría y palabras de emergencia', () => {
    expect(suggestTicketPriority('ascensor', 'no funciona')).toBe('high');
    expect(suggestTicketPriority('electricidad', 'apagón')).toBe('high');
    expect(suggestTicketPriority('seguridad', 'portón dañado')).toBe('high');
    expect(suggestTicketPriority('plomería', 'fuga en el baño')).toBe('high');
    expect(suggestTicketPriority('aseo', 'basura acumulada')).toBe('normal');
    expect(suggestTicketPriority(null, 'algo raro')).toBe('normal');
  });

  it('SLA por prioridad y fecha límite', () => {
    expect(SLA_HOURS).toEqual({ urgent: 8, high: 24, normal: 72, low: 120 });
    expect(slaHoursForPriority('urgent')).toBe(8);
    const from = new Date('2026-12-30T12:00:00.000Z');
    expect(slaDueAt('high', from)).toBe('2026-12-31T12:00:00.000Z');
    expect(slaDueAt('normal', from)).toBe('2027-01-02T12:00:00.000Z');
    expect(slaDueAt('low', from)).toBe('2027-01-04T12:00:00.000Z');
  });

  it('transiciones de estado permitidas', () => {
    expect(TICKET_STATUSES).toEqual(['open', 'in_progress', 'resolved', 'closed']);
    expect(isValidTicketTransition('open', 'in_progress')).toBe(true);
    expect(isValidTicketTransition('open', 'resolved')).toBe(true);
    expect(isValidTicketTransition('open', 'closed')).toBe(false);
    expect(isValidTicketTransition('in_progress', 'open')).toBe(true);
    expect(isValidTicketTransition('in_progress', 'resolved')).toBe(true);
    expect(isValidTicketTransition('in_progress', 'closed')).toBe(false);
    expect(isValidTicketTransition('resolved', 'in_progress')).toBe(true);
    expect(isValidTicketTransition('resolved', 'closed')).toBe(true);
    expect(isValidTicketTransition('closed', 'open')).toBe(true);
    expect(isValidTicketTransition('closed', 'resolved')).toBe(false);
    expect(isValidTicketTransition('open', 'open')).toBe(true);
  });

  it('encuesta a las 24 h de cerrado y KPI de satisfacción', () => {
    const closedAt = '2026-12-29T10:00:00.000Z';
    expect(isTicketClosedForSurvey(closedAt, new Date('2026-12-30T09:00:00.000Z'))).toBe(false);
    expect(isTicketClosedForSurvey(closedAt, new Date('2026-12-30T10:00:00.000Z'))).toBe(true);
    expect(isTicketClosedForSurvey(null)).toBe(false);
    expect(isTicketClosedForSurvey('fecha mala')).toBe(false);

    expect(satisfactionKpi([])).toEqual({ responses: 0, averageHundredths: 0 });
    expect(satisfactionKpi([5, 4, 4])).toEqual({ responses: 3, averageHundredths: 433 });
    expect(satisfactionKpi([5, 0, 9, 3])).toEqual({ responses: 2, averageHundredths: 400 });
    expect(satisfactionKpi([4, 5])).toEqual({ responses: 2, averageHundredths: 450 });
  });
});

describe('ops — reservas', () => {
  it('utilidades de tiempo y días', () => {
    expect(timeToMinutes('18:30')).toBe(1_110);
    expect(timeToMinutes('24:00')).toBeNull();
    expect(timeToMinutes('9:00')).toBeNull();
    expect(minutesToTime(1_110)).toBe('18:30');
    expect(minutesToTime(9_999)).toBe('23:59');
    expect(addHoursToTime('18:00', 2)).toBe('20:00');
    expect(addHoursToTime('x', 2)).toBeNull();
    expect(daysBetween('2026-12-30', '2026-12-31')).toBe(1);
    expect(daysBetween('2026-12-31', '2026-12-30')).toBe(-1);
    expect(daysBetween('mal', '2026-12-30')).toBe(0);
    // 2026-12-30 10:00 UTC = 05:00 en Panamá (UTC-5)
    const parts = panamaNowParts(new Date('2026-12-30T10:00:00.000Z'));
    expect(parts).toEqual({ date: '2026-12-30', minutes: 300 });
  });

  it('bloques de 2 horas con disponibilidad', () => {
    const slots = buildDaySlots(8, 22, [{ startTime: '18:00', endTime: '20:00' }]);
    expect(slots).toHaveLength(7);
    expect(slots[0]).toEqual({ start: '08:00', end: '10:00', available: true });
    expect(slots.find((slot) => slot.start === '18:00')).toEqual({
      start: '18:00',
      end: '20:00',
      available: false,
    });
    expect(slots.find((slot) => slot.start === '16:00')?.available).toBe(true);
    expect(slots.find((slot) => slot.start === '20:00')?.available).toBe(true);
    expect(buildDaySlots(8, 22, [], 1)).toHaveLength(14);
  });

  it('valida una reserva correcta (tarifa → pendiente de pago)', () => {
    expect(validateBooking(BASE_BOOKING)).toEqual({
      ok: true,
      totalCents: 5_000,
      status: 'pending_payment',
    });
    expect(
      validateBooking({ ...BASE_BOOKING, rules: { ...RULES, feeCents: 0 } }),
    ).toEqual({ ok: true, totalCents: 0, status: 'confirmed' });
  });

  it('rechaza reservas inválidas con su código', () => {
    const reject = (overrides: Partial<typeof BASE_BOOKING>) => {
      const result = validateBooking({ ...BASE_BOOKING, ...overrides });
      return result.ok ? null : result.code;
    };
    expect(reject({ date: '31/12/2026' })).toBe('FORMAT');
    expect(reject({ startTime: '25:00' })).toBe('FORMAT');
    expect(reject({ startTime: '20:00', endTime: '18:00' })).toBe('FORMAT');
    expect(reject({ startTime: '06:00', endTime: '08:00' })).toBe('HORIZON');
    expect(reject({ startTime: '07:00', endTime: '09:00' })).toBe('HORIZON');
    expect(
      validateBooking({
        ...BASE_BOOKING,
        startTime: '08:00',
        endTime: '20:00',
        rules: { ...RULES, maxHours: 4 },
      }),
    ).toMatchObject({ ok: false, code: 'DURATION' });
    expect(reject({ date: '2026-12-29' })).toBe('PAST');
    // 18:00 del 31/12 con 12 h de anticipación desde el 30/12 a las 10:00 → faltan 8 h
    expect(
      reject({ rules: { ...RULES, advanceHours: 48 } }),
    ).toBe('ADVANCE');
    expect(reject({ hasOverdue: true })).toBe('OVERDUE');
    expect(reject({ existing: [{ startTime: '19:00', endTime: '21:00' }] })).toBe('CONFLICT');
    expect(reject({ hasUnit: false })).toBe('NO_UNIT');
    // Sin tarifa no se requiere unidad
    expect(
      validateBooking({ ...BASE_BOOKING, hasUnit: false, rules: { ...RULES, feeCents: 0 } }).ok,
    ).toBe(true);
  });

  it('cotiza cancelación: plazo y devolución según política', () => {
    // 31/12 18:00 con 24 h de anticipación: desde el 30/12 10:00 hay 32 h → permitido
    const ok = quoteCancellation({
      date: '2026-12-31',
      startTime: '18:00',
      rules: RULES,
      today: '2026-12-30',
      nowMinutes: 600,
      paidCents: 5_000,
      chargeAmountCents: 5_000,
    });
    expect(ok).toEqual({ allowed: true, reason: null, refundCents: 5_000, unpaidCents: 0 });

    // Política sin devolución
    const noRefund = quoteCancellation({
      date: '2026-12-31',
      startTime: '18:00',
      rules: { ...RULES, refundPolicy: 'none' },
      today: '2026-12-30',
      nowMinutes: 600,
      paidCents: 5_000,
      chargeAmountCents: 5_000,
    });
    expect(noRefund).toMatchObject({ allowed: true, refundCents: 0 });

    // Devolución parcial (50 %)
    const half = quoteCancellation({
      date: '2026-12-31',
      startTime: '18:00',
      rules: { ...RULES, refundPctBps: 5_000 },
      today: '2026-12-30',
      nowMinutes: 600,
      paidCents: 5_000,
      chargeAmountCents: 5_000,
    });
    expect(half.refundCents).toBe(2_500);

    // Sin pagar: solo se anula el cargo pendiente
    const unpaid = quoteCancellation({
      date: '2026-12-31',
      startTime: '18:00',
      rules: RULES,
      today: '2026-12-30',
      nowMinutes: 600,
      paidCents: 0,
      chargeAmountCents: 5_000,
    });
    expect(unpaid).toMatchObject({ allowed: true, refundCents: 0, unpaidCents: 5_000 });

    // Fuera de plazo: 31/12 a las 14:00 (faltan 4 h)
    const late = quoteCancellation({
      date: '2026-12-31',
      startTime: '18:00',
      rules: RULES,
      today: '2026-12-30',
      nowMinutes: 600,
      paidCents: 5_000,
      chargeAmountCents: 5_000,
    });
    expect(late.allowed).toBe(true); // 32 h ≥ 24 h — todavía dentro del plazo
    const tooLate = quoteCancellation({
      date: '2026-12-31',
      startTime: '18:00',
      rules: { ...RULES, cancellationHours: 48 },
      today: '2026-12-30',
      nowMinutes: 600,
      paidCents: 5_000,
      chargeAmountCents: 5_000,
    });
    expect(tooLate).toMatchObject({ allowed: false, refundCents: 0 });
    expect(tooLate.reason).toContain('Fuera del plazo');
    expect(
      quoteCancellation({ ...BASE_BOOKING, startTime: 'x', today: '2026-12-30', nowMinutes: 0, paidCents: 0, chargeAmountCents: 0 }),
    ).toMatchObject({ allowed: false });
  });
});

describe('ops — comunicados y eventos', () => {
  const units = [
    { id: 'u1', towerName: 'Torre A' },
    { id: 'u2', towerName: 'Torre A' },
    { id: 'u3', towerName: 'Torre B' },
    { id: 'u4', towerName: null },
  ];
  const relations = [
    { unitId: 'u1', personId: 'p1' },
    { unitId: 'u2', personId: 'p2' },
    { unitId: 'u3', personId: 'p3' },
    { unitId: 'u4', personId: 'p4' },
  ];

  it('porcentaje de lectura total y por torre (bps enteros)', () => {
    expect(toBps(1, 4)).toBe(2_500);
    expect(toBps(0, 0)).toBe(0);
    expect(formatPctBps(2_500)).toBe('25.0 %');
    const stats = computeReadStats(units, relations, ['p1', 'p2', 'p1']);
    expect(stats).toEqual({
      totalUnits: 4,
      readUnits: 2,
      readPctBps: 5_000,
      byTower: [
        { tower: 'Sin torre', units: 1, readUnits: 0, pctBps: 0 },
        { tower: 'Torre A', units: 2, readUnits: 2, pctBps: 10_000 },
        { tower: 'Torre B', units: 1, readUnits: 0, pctBps: 0 },
      ],
    });
    expect(computeReadStats([], [], []).readPctBps).toBe(0);
  });

  it('resumen de RSVP', () => {
    expect(rsvpSummary([])).toEqual({ going: 0, notGoing: 0, total: 0 });
    expect(
      rsvpSummary([{ response: 'going' }, { response: 'not_going' }, { response: 'going' }, { response: 'otro' }]),
    ).toEqual({ going: 2, notGoing: 1, total: 3 });
  });
});

describe('fiscal — totales, RUC, XML y CUFE', () => {
  it('descompone el total con ITBMS incluido en centavos exactos', () => {
    expect(invoiceTotals(10_000, 0)).toEqual({
      subtotalCents: 10_000,
      taxCents: 0,
      totalCents: 10_000,
      itbmsBps: 0,
    });
    const taxed = invoiceTotals(10_700, 700);
    expect(taxed).toEqual({ subtotalCents: 10_000, taxCents: 700, totalCents: 10_700, itbmsBps: 700 });
    expect(invoiceTotals(12_050, 700).totalCents).toBe(12_050);
    expect(invoiceTotals(12_050, 700).subtotalCents + invoiceTotals(12_050, 700).taxCents).toBe(12_050);
    expect(() => invoiceTotals(0, 700)).toThrow(RangeError);
    expect(() => invoiceTotals(1.5, 700)).toThrow(RangeError);
    expect(() => invoiceTotals(100, -1)).toThrow(RangeError);
    expect(() => invoiceTotals(100, 3000)).toThrow(RangeError);
  });

  it('valida RUC y escapa XML', () => {
    expect(isValidRuc('8-123-456')).toBe(true);
    expect(isValidRuc('155123456')).toBe(true);
    expect(isValidRuc('A-123-456')).toBe(false);
    expect(isValidRuc('12345')).toBe(false);
    expect(isValidRuc('8-123')).toBe(false);
    expect(escapeXml('A & B <"C"> \'x\'')).toBe('A &amp; B &lt;&quot;C&quot;&gt; &apos;x&apos;');
  });

  it('genera XML de factura y nota de crédito con CUFE determinista', () => {
    const cufe = mockCufe({
      ruc: '8-123-456',
      invoiceNumber: 'FE-00000001',
      issueDate: '2026-12-30',
      totalCents: 10_700,
      docType: 'invoice',
    });
    expect(cufe).toMatch(/^FE-8-123-456-20261230-[0-9A-F]{12}$/);
    expect(
      mockCufe({
        ruc: '8-123-456',
        invoiceNumber: 'FE-00000001',
        issueDate: '2026-12-30',
        totalCents: 10_700,
        docType: 'invoice',
      }),
    ).toBe(cufe);

    const xml = buildInvoiceXml({
      invoiceNumber: 'FE-00000001',
      docType: 'invoice',
      issueDate: '2026-12-30',
      currency: 'USD',
      amounts: invoiceTotals(10_700, 700),
      issuer: { ruc: '8-123-456', legalName: 'PH Costa & Saber' },
      receptor: { name: 'Ana <Propietaria>', doc: '8-999-999', email: 'ana@test.local' },
      description: 'Cuota ordinaria 2026-12',
      cufe,
    });
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('<RUC>8-123-456</RUC>');
    expect(xml).toContain('<RazonSocial>PH Costa &amp; Saber</RazonSocial>');
    expect(xml).toContain('<Nombre>Ana &lt;Propietaria&gt;</Nombre>');
    expect(xml).toContain('<CorreoElectronico>ana@test.local</CorreoElectronico>');
    expect(xml).toContain('<SubTotal>100.00</SubTotal>');
    expect(xml).toContain('<ITBMS>7.00</ITBMS>');
    expect(xml).toContain('<Total>107.00</Total>');
    expect(xml).toContain(`<CUFE>${cufe}</CUFE>`);
    expect(xml).not.toContain('<DocumentoReferencia>');

    const note = buildInvoiceXml({
      invoiceNumber: 'FE-00000002',
      docType: 'credit_note',
      issueDate: '2026-12-31',
      currency: 'USD',
      amounts: invoiceTotals(10_700, 0),
      issuer: { ruc: '8-123-456', legalName: 'PH Costa & Saber' },
      receptor: { name: null, doc: null },
      description: 'Nota de crédito FE-00000001',
      parentNumber: 'FE-00000001',
      cufe: 'FE-NC',
    });
    expect(note).toContain('<TipoDocumento>NC</TipoDocumento>');
    expect(note).toContain('<DocumentoReferencia>FE-00000001</DocumentoReferencia>');
    expect(note).toContain('<Nombre>Consumidor final</Nombre>');
    expect(note).toContain('<Documento>CF</Documento>');
  });
});
