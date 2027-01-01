import { describe, expect, it } from 'vitest';
import { DomainValidationError } from '@/lib/errors';
import { renderConvocationPdf } from '@/lib/pdf/convocation-pdf';
import {
  buildConvocationText,
  computeConvocation,
  validateConvocation,
  type ConvocationInput,
} from '@/modules/assembly/convocation';
import {
  buildPushPayload,
  createWebPushSender,
  type PushSubscriptionRecord,
} from '@/modules/notifications/web-push';
import { buildMonthCalendar, monthKey, parseMonthKey, shiftMonth } from '@/modules/ops/calendar';
import { isOfxStatement, parseOfxBankStatement } from '@/modules/payments/reconcile';

const SUB: PushSubscriptionRecord = { endpoint: 'https://push.test/abc', p256dh: 'key', auth: 'secret' };

describe('P2-B — Web Push (FR-040)', () => {
  it('arma el payload JSON con topes y URL segura', () => {
    const payload = JSON.parse(buildPushPayload(`Título ${'x'.repeat(200)}`, `Cuerpo ${'y'.repeat(400)}`, 'https://evil.test')) as {
      title: string;
      body: string;
      url: string;
    };
    expect(payload.title.length).toBeLessThanOrEqual(120);
    expect(payload.body.length).toBeLessThanOrEqual(240);
    expect(payload.url).toBe('/');
    expect(JSON.parse(buildPushPayload('Hola', 'Mundo', '/mi-espacio/abc')).url).toBe('/mi-espacio/abc');
  });

  it('sin VAPID el envío queda skipped (no falla)', async () => {
    const sender = createWebPushSender({});
    expect(sender.configured).toBe(false);
    await expect(sender.send(SUB, '{}')).resolves.toEqual({
      status: 'skipped',
      error: 'Web push no configurado (VAPID)',
    });
  });

  it('configurado: envía con la dependencia inyectada o devuelve failed si lanza', async () => {
    const sent: Array<{ endpoint: string; payload: string }> = [];
    const ok = createWebPushSender(
      { VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv' },
      {
        sendNotification: async (subscription, payload) => {
          sent.push({ endpoint: subscription.endpoint, payload });
        },
      },
    );
    expect(ok.configured).toBe(true);
    await expect(ok.send(SUB, '{"title":"Hola"}')).resolves.toEqual({ status: 'sent' });
    expect(sent).toEqual([{ endpoint: SUB.endpoint, payload: '{"title":"Hola"}' }]);

    const failing = createWebPushSender(
      { VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv' },
      {
        sendNotification: async () => {
          throw new Error('410 Gone: la suscripción expiró');
        },
      },
    );
    const result = await failing.send(SUB, '{}');
    expect(result.status).toBe('failed');
    expect(result.error).toContain('410');
  });
});

describe('P2-B — Calendario mensual de reservas (FR-044)', () => {
  it('parseMonthKey valida YYYY-MM y cae al mes por defecto', () => {
    expect(parseMonthKey('2026-03', 2026, 1)).toEqual({ year: 2026, month: 3 });
    expect(parseMonthKey('2026-13', 2026, 1)).toEqual({ year: 2026, month: 1 });
    expect(parseMonthKey('marzo', 2026, 5)).toEqual({ year: 2026, month: 5 });
    expect(parseMonthKey(undefined, 2026, 12)).toEqual({ year: 2026, month: 12 });
    expect(parseMonthKey('1999-05', 2026, 6)).toEqual({ year: 2026, month: 6 });
    expect(monthKey(2026, 2)).toBe('2026-02');
  });

  it('shiftMonth cruza años en ambos sentidos', () => {
    expect(shiftMonth(2026, 1, -1)).toEqual({ year: 2025, month: 12 });
    expect(shiftMonth(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth(2026, 6, 0)).toEqual({ year: 2026, month: 6 });
    expect(shiftMonth(2026, 6, -18)).toEqual({ year: 2024, month: 12 });
  });

  it('rejilla lunes→domingo con relleno y reservas agrupadas/ordenadas', () => {
    // 2026-01-01 es jueves → 3 celdas vacías iniciales (Lun, Mar, Mié).
    const grid = buildMonthCalendar(2026, 1, [
      { id: 'r2', date: '2026-01-10', startTime: '18:00', endTime: '20:00', status: 'confirmed', amenityName: 'Salón' },
      { id: 'r1', date: '2026-01-10', startTime: '10:00', endTime: '12:00', status: 'confirmed', amenityName: 'Salón' },
      { id: 'r3', date: '2026-02-01', startTime: '09:00', endTime: '11:00', status: 'confirmed', amenityName: 'Gimnasio' },
    ]);
    expect(grid.length % 7).toBe(0);
    expect(grid.length).toBe(35);
    expect(grid[0]).toEqual({ date: null, day: null, items: [] });
    expect(grid[2]).toEqual({ date: null, day: null, items: [] });
    expect(grid[3]).toMatchObject({ date: '2026-01-01', day: 1, items: [] });
    expect(grid[33]).toMatchObject({ date: '2026-01-31', day: 31 });
    const jan10 = grid.find((cell) => cell.date === '2026-01-10');
    expect(jan10?.items.map((item) => item.id)).toEqual(['r1', 'r2']);
    // Reserva de otro mes no aparece en enero.
    expect(grid.some((cell) => cell.items.some((item) => item.id === 'r3'))).toBe(false);

    // Febrero 2026: 1 de febrero es domingo → 6 celdas iniciales + 28 días = 34 → 35.
    const feb = buildMonthCalendar(2026, 2, []);
    expect(feb.length).toBe(35);
    expect(feb[6]).toMatchObject({ date: '2026-02-01', day: 1 });
  });

  it('rechaza años y meses inválidos', () => {
    expect(() => buildMonthCalendar(2026, 0, [])).toThrow(RangeError);
    expect(() => buildMonthCalendar(2026, 13, [])).toThrow(RangeError);
    expect(() => buildMonthCalendar(1999, 5, [])).toThrow(RangeError);
  });
});

describe('P2-B — Convocatoria a asamblea (Ley 284 de 2022)', () => {
  const base: ConvocationInput = {
    communityName: 'PH Costa del Saber',
    assemblyDate: '2026-03-20',
    assemblyTime: '18:00',
    noticeDays: 15,
    location: 'Salón de eventos',
    agenda: ['Aprobación del presupuesto 2027', 'Informe de administración'],
  };

  it('valida anticipación 10–20 días, fecha, hora, lugar y agenda', () => {
    expect(validateConvocation(base)).toEqual([]);
    expect(validateConvocation({ ...base, noticeDays: 9 }).join(' ')).toMatch(/entre 10 y 20/);
    expect(validateConvocation({ ...base, noticeDays: 21 }).join(' ')).toMatch(/entre 10 y 20/);
    expect(validateConvocation({ ...base, noticeDays: 12.5 }).join(' ')).toMatch(/entre 10 y 20/);
    expect(validateConvocation({ ...base, assemblyDate: '2026-02-30' }).join(' ')).toMatch(/Fecha/);
    expect(validateConvocation({ ...base, assemblyTime: '25:00' }).join(' ')).toMatch(/Hora/);
    expect(validateConvocation({ ...base, location: ' ' }).join(' ')).toMatch(/Lugar/);
    expect(validateConvocation({ ...base, agenda: [] }).join(' ')).toMatch(/agenda/);
    expect(validateConvocation({ ...base, agenda: ['ok', 'no'] }).join(' ')).toMatch(/agenda/);
    expect(validateConvocation({ ...base, communityName: 'PH' }).join(' ')).toMatch(/Nombre/);
  });

  it('calcula fecha de convocatoria, hora de Panamá y segunda convocatoria (+1 h)', () => {
    const computed = computeConvocation(base);
    expect(computed).toEqual({
      assemblyAtIso: '2026-03-20T23:00:00.000Z',
      secondCallAtIso: '2026-03-21T00:00:00.000Z',
      callDate: '2026-03-05',
      noticeDays: 15,
    });
    expect(computeConvocation({ ...base, noticeDays: 10 }).callDate).toBe('2026-03-10');
    expect(computeConvocation({ ...base, noticeDays: 20 }).callDate).toBe('2026-02-28');
    expect(() => computeConvocation({ ...base, noticeDays: 3 })).toThrow(DomainValidationError);
  });

  it('texto cita la Ley 284 y enumera la agenda', () => {
    const text = buildConvocationText(base, computeConvocation(base));
    expect(text).toContain('PH Costa del Saber');
    expect(text).toContain('Ley 284 de 2022');
    expect(text).toContain('1. Aprobación del presupuesto 2027');
    expect(text).toContain('2. Informe de administración');
    expect(text).toContain('2026-03-05');
    expect(text).toContain('segunda convocatoria');
    expect(text).toContain('una hora después');
  });

  it('PDF de convocatoria con encabezado %PDF', async () => {
    const pdf = await renderConvocationPdf({
      communityName: base.communityName,
      text: buildConvocationText(base, computeConvocation(base)),
    });
    expect(pdf.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(600);
  });
});

describe('P2-B — Extractos OFX (FR-030)', () => {
  const OFX = `OFXHEADER:100
DATA:OFXSGML
<OFX>
<BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260115120000[-5:EST]<TRNAMT>101.00<FITID>TX-001<NAME>Pago ACH A-101</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260116<TRNAMT>-25.50<FITID>TX-002<MEMO>Cargo bancario</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1>
</OFX>`;

  it('detecta OFX', () => {
    expect(isOfxStatement(OFX)).toBe(true);
    expect(isOfxStatement('fecha,descripcion,monto\n2026-01-01,Pago,10.00')).toBe(false);
    expect(isOfxStatement('OFXHEADER:100\nDATA:OFXSGML')).toBe(true);
  });

  it('parsea transacciones con signo, fecha, descripción y FITID', () => {
    const parsed = parseOfxBankStatement(OFX);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toEqual([
      { date: '2026-01-15', description: 'Pago ACH A-101', amountCents: 10_100, reference: 'TX-001' },
      { date: '2026-01-16', description: 'Cargo bancario', amountCents: -2_550, reference: 'TX-002' },
    ]);
  });

  it('reporta transacciones inválidas y archivos sin STMTTRN', () => {
    const bad = parseOfxBankStatement(
      `<OFX><STMTTRN><DTPOSTED>20261399<TRNAMT>10.00<NAME>Mala fecha</STMTTRN><STMTTRN><DTPOSTED>20260101<TRNAMT>abc<NAME>Monto malo</STMTTRN></OFX>`,
    );
    expect(bad.rows).toEqual([]);
    expect(bad.errors.map((error) => error.line)).toEqual([1, 2]);
    expect(bad.errors[0]?.message).toMatch(/Fecha OFX/);
    expect(bad.errors[1]?.message).toMatch(/Monto OFX/);
    const empty = parseOfxBankStatement('<OFX></OFX>');
    expect(empty.rows).toEqual([]);
    expect(empty.errors[0]?.message).toMatch(/STMTTRN/);
  });
});
