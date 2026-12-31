import { describe, expect, it } from 'vitest';
import { DomainValidationError } from '@/lib/errors';
import {
  normalizeBankDate,
  parseBankStatementCsv,
  parseSignedCents,
  proposeMatches,
  splitCsvLine,
  summarizeProposals,
  type ReconciliationCandidate,
} from '@/modules/payments/reconcile';

describe('reconcile — importación de extracto bancario', () => {
  it('divide CSV respetando comillas dobles y separador ;', () => {
    expect(splitCsvLine('fecha,descripcion,monto')).toEqual(['fecha', 'descripcion', 'monto']);
    expect(splitCsvLine('2026-01-10,"DEPOSITO, YAPPY ""A-101""",101.00')).toEqual([
      '2026-01-10',
      'DEPOSITO, YAPPY "A-101"',
      '101.00',
    ]);
    expect(splitCsvLine('a;b;c')).toEqual(['a', 'b', 'c']);
  });

  it('normaliza fechas ISO y DD/MM/AAAA y rechaza inválidas', () => {
    expect(normalizeBankDate('2026-01-10')).toBe('2026-01-10');
    expect(normalizeBankDate('5/1/2026')).toBe('2026-01-05');
    expect(normalizeBankDate('31/12/2025')).toBe('2025-12-31');
    expect(() => normalizeBankDate('2026-02-30')).toThrow(DomainValidationError);
    expect(() => normalizeBankDate('31/02/2026')).toThrow(DomainValidationError);
    expect(() => normalizeBankDate('10-01-2026')).toThrow(DomainValidationError);
  });

  it('convierte montos con signo a centavos enteros', () => {
    expect(parseSignedCents('101.00')).toBe(10_100);
    expect(parseSignedCents('-45.5')).toBe(-4_550);
    expect(parseSignedCents('+1,234.56')).toBe(123_456);
    expect(parseSignedCents('0.01')).toBe(1);
    expect(() => parseSignedCents('abc')).toThrow(DomainValidationError);
    expect(() => parseSignedCents('12.345')).toThrow(DomainValidationError);
  });

  it('parsea un extracto con encabezados en español y referencia opcional', () => {
    const csv = `fecha,descripción,monto,referencia
2026-01-10,DEPOSITO YAPPY A-101,98.47,ref-1
09/01/2026,COMISION BANCO,-2.50,
2026-01-11,"TRANSFERENCIA, ACH",101.00,"TXN-77"`;

    const result = parseBankStatementCsv(csv);
    expect(result.errors).toEqual([]);
    expect(result.rows).toEqual([
      { date: '2026-01-10', description: 'DEPOSITO YAPPY A-101', amountCents: 9_847, reference: 'ref-1' },
      { date: '2026-01-09', description: 'COMISION BANCO', amountCents: -250, reference: null },
      { date: '2026-01-11', description: 'TRANSFERENCIA, ACH', amountCents: 10_100, reference: 'TXN-77' },
    ]);
  });

  it('acepta columnas separadas de credito y debito', () => {
    const csv = `fecha;descripcion;credito;debito
2026-01-10;PAGO A-101;101.00;
2026-01-11;PAGO PROVEEDOR;;45.00`;
    const result = parseBankStatementCsv(csv);
    expect(result.errors).toEqual([]);
    expect(result.rows.map((row) => row.amountCents)).toEqual([10_100, -4_500]);
  });

  it('reporta errores por línea sin descartar filas válidas', () => {
    const csv = `fecha,descripcion,monto
2026-01-10,OK,10.00
fecha-mala,Mal fecha,10.00
2026-01-10,,10.00
2026-01-10,Cero,0
2026-01-10,Monto raro,abc
2026-01-11,OK 2,20.00`;
    const result = parseBankStatementCsv(csv);
    expect(result.rows).toHaveLength(2);
    expect(result.errors.map((error) => error.line)).toEqual([3, 4, 5, 6]);
  });

  it('rechaza encabezados faltantes o extracto vacío', () => {
    expect(parseBankStatementCsv('').errors[0]?.message).toMatch(/vacío/);
    const noDate = parseBankStatementCsv('descripcion,monto\nA,1.00');
    expect(noDate.errors.map((e) => e.message)).toContain('Falta la columna de fecha');
    const noAmount = parseBankStatementCsv('fecha,descripcion\n2026-01-01,A');
    expect(noAmount.errors.some((e) => /monto/.test(e.message))).toBe(true);
  });
});

describe('reconcile — propuestas de coincidencia banco ↔ pagos', () => {
  const candidates: ReconciliationCandidate[] = [
    { id: 'pay-1', kind: 'payment', amountCents: 9_847, date: '2026-01-10', reference: 'ref-1', label: 'A-101 · Yappy' },
    { id: 'pay-2', kind: 'payment', amountCents: 10_100, date: '2026-01-20', reference: 'TXN-9', label: 'A-102 · ACH' },
    { id: 'pay-3', kind: 'payment', amountCents: 5_000, date: '2026-01-15', reference: 'ref-3', label: 'B-101 · Tarjeta' },
    { id: 'pay-4', kind: 'payment', amountCents: 5_000, date: '2026-01-16', reference: 'ref-4', label: 'B-102 · Tarjeta' },
    { id: 'exp-1', kind: 'expense', amountCents: -250, date: '2026-01-09', reference: null, label: 'Vigilancia' },
  ];

  const proposals = proposeMatches(
    [
      { id: 'tx-1', date: '2026-01-10', description: 'DEP YAPPY', amountCents: 9_847, reference: 'ref-1' },
      { id: 'tx-2', date: '2026-01-22', description: 'DEP ACH', amountCents: 10_100, reference: null },
      { id: 'tx-3', date: '2026-01-15', description: 'DEP TARJETA', amountCents: 5_000, reference: null },
      { id: 'tx-4', date: '2026-01-09', description: 'COMISION', amountCents: -250, reference: null },
      { id: 'tx-5', date: '2026-01-10', description: 'OTRO', amountCents: 77_700, reference: null },
      { id: 'tx-6', date: '2026-01-21', description: 'DEP TARDE', amountCents: 5_000, reference: 'ref-4' },
    ],
    candidates,
  );

  it('marca coincidencia exacta con referencia (100) y sin referencia (90)', () => {
    const exact = proposals.find((p) => p.transactionId === 'tx-1');
    expect(exact).toMatchObject({
      status: 'matched',
      candidateId: 'pay-1',
      candidateKind: 'payment',
      confidence: 100,
    });
    expect(exact?.reason).toMatch(/referencia/);
    const byDate = proposals.find((p) => p.transactionId === 'tx-2');
    expect(byDate).toMatchObject({ status: 'matched', candidateId: 'pay-2', confidence: 90 });
  });

  it('detecta ambigüedad y coincidencia probable por fecha lejana', () => {
    expect(proposals.find((p) => p.transactionId === 'tx-3')).toMatchObject({
      status: 'ambiguous',
      confidence: 50,
    });
    expect(proposals.find((p) => p.transactionId === 'tx-6')).toMatchObject({
      status: 'probable',
      candidateId: 'pay-4',
      confidence: 70,
    });
  });

  it('empareja débitos con gastos y deja sin coincidencia lo que no cuadra', () => {
    expect(proposals.find((p) => p.transactionId === 'tx-4')).toMatchObject({
      status: 'matched',
      candidateId: 'exp-1',
      candidateKind: 'expense',
    });
    expect(proposals.find((p) => p.transactionId === 'tx-5')).toMatchObject({
      status: 'unmatched',
      candidateId: null,
      confidence: 0,
    });
  });

  it('resume las propuestas por estado', () => {
    expect(summarizeProposals(proposals)).toEqual({
      matched: 3,
      probable: 1,
      ambiguous: 1,
      unmatched: 1,
    });
  });
});
