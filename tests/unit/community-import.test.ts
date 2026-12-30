import { describe, expect, it } from 'vitest';
import {
  parseAreaM2,
  parseCsvRecords,
  parsePercentToBps,
  parseUnitsCsv,
  toImportPayload,
} from '@/modules/communities/import';

const HEADER = 'torre,unidad,área,coeficiente,propietario,email,teléfono';

describe('import — conversión de porcentajes y áreas', () => {
  it('convierte porcentajes a bps sin float', () => {
    expect(parsePercentToBps('25')).toBe(2_500);
    expect(parsePercentToBps('12.5')).toBe(1_250);
    expect(parsePercentToBps('12,5 %')).toBe(1_250);
    expect(parsePercentToBps('0')).toBe(0);
    expect(parsePercentToBps('100')).toBe(10_000);
    expect(parsePercentToBps('8.25')).toBe(825);
  });

  it('rechaza porcentajes inválidos', () => {
    expect(() => parsePercentToBps('100.01')).toThrow(/100 %/);
    expect(() => parsePercentToBps('12.345')).toThrow(/inválido/i);
    expect(() => parsePercentToBps('abc')).toThrow(/inválido/i);
    expect(() => parsePercentToBps('-5')).toThrow(/inválido/i);
    expect(() => parsePercentToBps('')).toThrow(/inválido/i);
  });

  it('parsea áreas opcionales con hasta 2 decimales', () => {
    expect(parseAreaM2('')).toBeNull();
    expect(parseAreaM2('95.5')).toBe(95.5);
    expect(parseAreaM2('95,50')).toBe(95.5);
    expect(parseAreaM2('0')).toBe(0);
    expect(() => parseAreaM2('-1')).toThrow(/Área inválida/);
    expect(() => parseAreaM2('1.234')).toThrow(/Área inválida/);
    expect(() => parseAreaM2('abc')).toThrow(/Área inválida/);
  });
});

describe('import — parser CSV', () => {
  it('soporta BOM, CRLF, comillas y comas dentro de comillas', () => {
    const csv = '\uFEFFtorre,unidad,propietario\r\n"A","A-101","Pérez, Luis"\r\nB,B-101,"Dijo ""hola"""\r\n\r\n';
    const records = parseCsvRecords(csv);
    expect(records).toHaveLength(3);
    expect(records[0]).toMatchObject({ line: 1, fields: ['torre', 'unidad', 'propietario'] });
    expect(records[1]).toMatchObject({ line: 2, fields: ['A', 'A-101', 'Pérez, Luis'] });
    expect(records[2]).toMatchObject({ line: 3, fields: ['B', 'B-101', 'Dijo "hola"'] });
  });

  it('numera líneas correctamente con saltos dentro de comillas', () => {
    const csv = 'a,b\n"x\ny",2\nz,3';
    const records = parseCsvRecords(csv);
    expect(records[1]?.fields).toEqual(['x\ny', '2']);
    expect(records[2]).toMatchObject({ line: 4, fields: ['z', '3'] });
  });
});

describe('import — parseUnitsCsv', () => {
  it('parsea un CSV válido al 100 % con propietarios', () => {
    const csv = [
      HEADER,
      'Torre A,A-101,95.50,30,Luis Pérez,luis@demo.noova.ph,507-6000-1234',
      'Torre A,A-102,90,25,,,',
      'Torre B,B-101,85.25,25,Ana Ríos,ANA@demo.noova.ph,',
      'Torre B,B-102,80,20,,,',
    ].join('\n');

    const parsed = parseUnitsCsv(csv);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toHaveLength(4);
    expect(parsed.rows[0]).toEqual({
      line: 2,
      tower: 'Torre A',
      code: 'A-101',
      areaM2: 95.5,
      coefficientBps: 3_000,
      ownerName: 'Luis Pérez',
      ownerEmail: 'luis@demo.noova.ph',
      ownerPhone: '+50760001234',
    });
    expect(parsed.rows[1]).toMatchObject({ ownerName: null, ownerEmail: null, ownerPhone: null });
    expect(parsed.rows[2]?.ownerEmail).toBe('ana@demo.noova.ph');
    expect(parsed.summary).toEqual({
      totalRows: 4,
      validRows: 4,
      errorCount: 0,
      coefficientSumBps: 10_000,
      coefficientSumOk: true,
      towers: 2,
      unitsWithOwner: 2,
      ready: true,
    });
  });

  it('acepta encabezados con alias y espacios', () => {
    const csv =
      'Tower, Unit , Area M2, Coeficiente, Owner, Correo, Phone\nA, 1a ,, 50 ,,x@y.com,\nA, 1b ,, 50 ,,,\n';
    const parsed = parseUnitsCsv(csv);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[0]).toMatchObject({ code: '1A', areaM2: null, coefficientBps: 5_000 });
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.summary.coefficientSumOk).toBe(true);
  });

  it('reporta columna obligatoria faltante', () => {
    const parsed = parseUnitsCsv('torre,unidad,propietario\nA,A-101,Luis');
    expect(parsed.rows).toEqual([]);
    expect(parsed.errors.map((e) => e.code)).toEqual(['MISSING_COLUMN']);
    expect(parsed.errors[0]).toMatchObject({ line: 1, field: 'coefficient' });
    expect(parsed.summary.ready).toBe(false);
  });

  it('reporta errores por fila con su línea y no incluye filas inválidas', () => {
    const csv = [
      HEADER,
      'Torre A,A-101,95,50,Luis,,',
      ',A-102,90,25,,,',
      'Torre A,A-103,90,25.123,,,',
      'Torre A,A-104,-5,25,Luis,correo-malo,123',
      'Torre A,A-105,90,25,,solo@email.com,',
    ].join('\n');

    const parsed = parseUnitsCsv(csv);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows.map((r) => r.code)).toEqual(['A-101', 'A-105']);
    expect(parsed.rows[1]?.ownerEmail).toBe('solo@email.com');
    expect(parsed.summary.totalRows).toBe(5);
    expect(parsed.summary.validRows).toBe(2);
    expect(parsed.summary.coefficientSumOk).toBe(false);

    const byLine = new Map<number, string[]>();
    for (const error of parsed.errors) {
      byLine.set(error.line, [...(byLine.get(error.line) ?? []), error.code]);
    }
    expect(byLine.get(3)).toEqual(['TOWER_REQUIRED']);
    expect(byLine.get(4)).toEqual(['INVALID_COEFFICIENT']);
    expect(byLine.get(5)).toEqual(['INVALID_AREA', 'INVALID_EMAIL', 'INVALID_PHONE']);
    expect(byLine.get(6)).toBeUndefined();
    expect(parsed.summary.ready).toBe(false);
  });

  it('detecta unidades duplicadas en el archivo', () => {
    const csv = [HEADER, 'A,A-101,,50,,,', 'B,a-101,,50,,,'].join('\n');
    const parsed = parseUnitsCsv(csv);
    expect(parsed.errors).toEqual([
      expect.objectContaining({ line: 3, code: 'DUPLICATE_UNIT', field: 'code' }),
    ]);
    expect(parsed.rows).toHaveLength(1);
  });

  it('maneja archivo vacío o solo encabezado', () => {
    expect(parseUnitsCsv('').errors[0]?.code).toBe('EMPTY_FILE');
    const headerOnly = parseUnitsCsv(HEADER);
    expect(headerOnly.errors[0]?.code).toBe('NO_ROWS');
    expect(headerOnly.summary.ready).toBe(false);
  });

  it('marca la suma de coeficientes y respeta la tolerancia', () => {
    const csv = [HEADER, 'A,A-101,,60,,,', 'A,A-102,,39.5,,,'].join('\n');
    const strict = parseUnitsCsv(csv);
    expect(strict.errors).toEqual([]);
    expect(strict.summary.coefficientSumBps).toBe(9_950);
    expect(strict.summary.coefficientSumOk).toBe(false);
    expect(strict.summary.ready).toBe(false);
    expect(strict.summary.totalRows).toBe(2);

    const tolerant = parseUnitsCsv(csv, { toleranceBps: 50 });
    expect(tolerant.summary.coefficientSumOk).toBe(true);
    expect(tolerant.summary.ready).toBe(true);
  });

  it('conserva filas válidas aunque otras tengan error (vista previa parcial)', () => {
    const csv = [HEADER, 'A,A-101,,25,,,', 'A,A-102,,75,,,', 'A,A-103,,x,,,'].join('\n');
    const parsed = parseUnitsCsv(csv);
    expect(parsed.rows.map((r) => r.code)).toEqual(['A-101', 'A-102']);
    expect(parsed.summary.coefficientSumOk).toBe(true);
    expect(parsed.summary.errorCount).toBe(1);
    expect(parsed.summary.ready).toBe(false);
  });

  it('traduce el payload para la RPC de importación', () => {
    const csv = [HEADER, 'Torre A,A-101,95.5,100,Luis,luis@demo.noova.ph,+50760001234'].join('\n');
    const parsed = parseUnitsCsv(csv);
    expect(toImportPayload(parsed.rows)).toEqual([
      {
        tower: 'Torre A',
        code: 'A-101',
        area_m2: 95.5,
        coefficient_bps: 10_000,
        owner_name: 'Luis',
        owner_email: 'luis@demo.noova.ph',
        owner_phone: '+50760001234',
      },
    ]);
  });
});
