import { describe, expect, it } from 'vitest';
import {
  COEFFICIENT_TOTAL_BPS,
  DomainValidationError,
  assertCoefficientTotal,
  canAddCoefficient,
  coefficientSummary,
  normalizeUnitCode,
  validateCommunityConfig,
  validateTowerName,
  validateUnitInput,
} from '@/modules/communities/communities';

describe('communities — configuración de la PH', () => {
  it('aplica valores por defecto legales', () => {
    const config = validateCommunityConfig({ name: '  PH Costa del Saber  ' });
    expect(config).toEqual({
      name: 'PH Costa del Saber',
      legalName: null,
      ruc: null,
      province: null,
      currency: 'USD',
      dueDay: 5,
      lateFeeBps: 0,
      reserveRateBps: 100,
    });
  });

  it('normaliza moneda y campos opcionales', () => {
    const config = validateCommunityConfig({
      name: 'PH Norte',
      legalName: ' Propiedad Horizontal Norte ',
      ruc: ' RUC-123 ',
      province: 'Panamá',
      currency: 'pab',
      dueDay: 15,
      lateFeeBps: 2_000,
      reserveRateBps: 150,
    });
    expect(config.currency).toBe('PAB');
    expect(config.legalName).toBe('Propiedad Horizontal Norte');
    expect(config.lateFeeBps).toBe(2_000);
    expect(config.dueDay).toBe(15);
  });

  it('rechaza configuración inválida o fuera de la Ley 284', () => {
    expect(() => validateCommunityConfig({ name: 'PH' })).toThrow(DomainValidationError);
    expect(() => validateCommunityConfig({ name: 'PH Demo', currency: 'EUR' })).toThrow(/moneda/i);
    expect(() => validateCommunityConfig({ name: 'PH Demo', dueDay: 0 })).toThrow(/vencimiento/i);
    expect(() => validateCommunityConfig({ name: 'PH Demo', dueDay: 29 })).toThrow(/vencimiento/i);
    expect(() => validateCommunityConfig({ name: 'PH Demo', dueDay: 5.5 })).toThrow(/vencimiento/i);
    expect(() => validateCommunityConfig({ name: 'PH Demo', lateFeeBps: 2_001 })).toThrow(/20 %/);
    expect(() => validateCommunityConfig({ name: 'PH Demo', lateFeeBps: -1 })).toThrow();
    expect(() => validateCommunityConfig({ name: 'PH Demo', reserveRateBps: 99 })).toThrow(/1 %/);
    expect(() => validateCommunityConfig({ name: 'PH Demo', reserveRateBps: 6_000 })).toThrow();
    expect(() =>
      validateCommunityConfig({ name: 'PH Demo', legalName: 'x'.repeat(161) }),
    ).toThrow();
  });

  it('valida nombres de torre', () => {
    expect(validateTowerName('  Torre A ')).toBe('Torre A');
    expect(() => validateTowerName('')).toThrow(DomainValidationError);
    expect(() => validateTowerName('T'.repeat(81))).toThrow(DomainValidationError);
  });
});

describe('communities — unidades y coeficientes', () => {
  it('normaliza el código y acepta coeficiente 0 (parqueos)', () => {
    const unit = validateUnitInput({
      code: ' a-101 ',
      towerId: 't1',
      floor: 1,
      areaM2: 95.5,
      coefficientBps: 0,
    });
    expect(unit).toEqual({
      code: 'A-101',
      towerId: 't1',
      floor: 1,
      areaM2: 95.5,
      coefficientBps: 0,
    });
    expect(normalizeUnitCode('b-202')).toBe('B-202');
  });

  it('rechaza coeficientes y áreas inválidas', () => {
    expect(() => validateUnitInput({ code: 'A-1', coefficientBps: -1 })).toThrow(DomainValidationError);
    expect(() => validateUnitInput({ code: 'A-1', coefficientBps: 10_001 })).toThrow(
      DomainValidationError,
    );
    expect(() => validateUnitInput({ code: 'A-1', coefficientBps: 12.5 })).toThrow(
      DomainValidationError,
    );
    expect(() => validateUnitInput({ code: '', coefficientBps: 100 })).toThrow(DomainValidationError);
    expect(() => validateUnitInput({ code: 'A-1', coefficientBps: 100, areaM2: 10.123 })).toThrow(
      DomainValidationError,
    );
    expect(() => validateUnitInput({ code: 'A-1', coefficientBps: 100, areaM2: -5 })).toThrow(
      DomainValidationError,
    );
    expect(() => validateUnitInput({ code: 'A-1', coefficientBps: 100, floor: 1.5 })).toThrow(
      DomainValidationError,
    );
  });

  it('resume la suma de coeficientes con tolerancia', () => {
    const units = [
      { coefficientBps: 4_000 },
      { coefficientBps: 3_000 },
      { coefficientBps: 2_000 },
      { coefficientBps: 1_000 },
    ];
    expect(coefficientSummary(units)).toEqual({
      sumBps: 10_000,
      totalBps: COEFFICIENT_TOTAL_BPS,
      missingBps: 0,
      ok: true,
    });
    expect(coefficientSummary([{ coefficientBps: 9_996 }])).toMatchObject({
      sumBps: 9_996,
      missingBps: 4,
      ok: false,
    });
    expect(coefficientSummary([{ coefficientBps: 9_996 }], 5).ok).toBe(true);
    expect(coefficientSummary([{ coefficientBps: 10_050 }])).toMatchObject({
      missingBps: -50,
      ok: false,
    });
    expect(() => coefficientSummary(units, -1)).toThrow(DomainValidationError);
    expect(() => coefficientSummary(units, 501)).toThrow(DomainValidationError);
  });

  it('exige que los coeficientes sumen 100 % al cerrar la estructura', () => {
    expect(() => assertCoefficientTotal([{ coefficientBps: 4_000 }, { coefficientBps: 3_000 }])).toThrow(
      /100 %/,
    );
    expect(() => assertCoefficientTotal([])).toThrow(/no tiene unidades/);
    expect(() => assertCoefficientTotal([{ coefficientBps: 10_000 }])).not.toThrow();
    expect(() => assertCoefficientTotal([{ coefficientBps: 9_996 }], 5)).not.toThrow();
  });

  it('impide exceder el 100 % al agregar unidades manualmente', () => {
    expect(canAddCoefficient(9_000, 1_000)).toBe(true);
    expect(canAddCoefficient(9_000, 1_001)).toBe(false);
    expect(canAddCoefficient(0, 0)).toBe(true);
    expect(canAddCoefficient(-1, 100)).toBe(false);
    expect(canAddCoefficient(100, -10)).toBe(false);
  });
});
