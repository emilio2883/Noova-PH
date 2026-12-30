import { describe, expect, it } from 'vitest';
import {
  allocateByWeights,
  applyBps,
  assertBps,
  assertCents,
  formatCents,
  parseCents,
} from '@/lib/money';

describe('money — enteros en centavos', () => {
  it('rechaza floats, negativos y valores no finitos', () => {
    expect(() => assertCents(10.5)).toThrow(RangeError);
    expect(() => assertCents(-1)).toThrow(RangeError);
    expect(() => assertCents(Number.NaN)).toThrow(RangeError);
    expect(() => assertCents(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => assertCents(100)).not.toThrow();
  });

  it('valida bps en el rango legal', () => {
    expect(() => assertBps(2000, 'late_fee')).not.toThrow();
    expect(() => assertBps(10_001)).toThrow(RangeError);
    expect(() => assertBps(-1)).toThrow(RangeError);
    expect(() => assertBps(15_000, 'bps', true)).not.toThrow();
  });

  it('parsea montos decimales sin usar float', () => {
    expect(parseCents('1,234.56')).toBe(123_456);
    expect(parseCents('1234.5')).toBe(123_450);
    expect(parseCents('0.01')).toBe(1);
    expect(parseCents('10')).toBe(1_000);
    expect(parseCents('0')).toBe(0);
    expect(() => parseCents('1.234')).toThrow(RangeError);
    expect(() => parseCents('-5')).toThrow(RangeError);
    expect(() => parseCents('abc')).toThrow(RangeError);
    expect(() => parseCents('')).toThrow(RangeError);
  });

  it('formatea USD y PAB con separadores y signo', () => {
    expect(formatCents(123_456, 'PAB')).toBe('B/. 1,234.56');
    expect(formatCents(123_456, 'USD')).toBe('US$ 1,234.56');
    expect(formatCents(5, 'PAB')).toBe('B/. 0.05');
    expect(formatCents(0, 'PAB')).toBe('B/. 0.00');
    expect(formatCents(-5, 'PAB')).toBe('-B/. 0.05');
    expect(formatCents(100_000_000, 'USD')).toBe('US$ 1,000,000.00');
  });

  it('aplica tasas en bps con redondeo half-up', () => {
    expect(applyBps(18_500, 2_000)).toBe(3_700);
    expect(applyBps(10_000, 100)).toBe(100);
    expect(applyBps(100, 333)).toBe(3);
    expect(150 * 333).toBe(49_950);
    expect(applyBps(150, 333)).toBe(5);
    expect(applyBps(0, 2_000)).toBe(0);
  });

  it('reparte por coeficientes sin perder centavos', () => {
    expect(allocateByWeights(18_500, [4_000, 3_000, 2_000, 1_000])).toEqual([
      7_400, 5_550, 3_700, 1_850,
    ]);
    expect(allocateByWeights(100, [3_333, 3_333, 3_334])).toEqual([33, 33, 34]);
    expect(allocateByWeights(100, [5_000, 5_000])).toEqual([50, 50]);
    expect(allocateByWeights(1, [5_000, 5_000])).toEqual([1, 0]);
    expect(allocateByWeights(0, [5_000, 5_000])).toEqual([0, 0]);
  });

  it('respeta los pesos con el mayor residuo en un barrido de 200 totales', () => {
    const weights = [1_000, 950, 900, 850, 800, 750, 700, 650, 600, 550, 500, 450, 400, 350, 300, 250];
    expect(weights.reduce((sum, w) => sum + w, 0)).toBe(10_000);
    for (let total = 0; total <= 200; total += 1) {
      const parts = allocateByWeights(total, weights);
      expect(parts.reduce((sum, part) => sum + part, 0)).toBe(total);
      expect(parts.every((part) => Number.isInteger(part) && part >= 0)).toBe(true);
    }
  });

  it('rechaza pesos inválidos', () => {
    expect(() => allocateByWeights(100, [])).toThrow(RangeError);
    expect(() => allocateByWeights(100, [5_000, 4_000])).toThrow(RangeError);
    expect(() => allocateByWeights(100, [10_001])).toThrow(RangeError);
    expect(() => allocateByWeights(-1, [10_000])).toThrow(RangeError);
    expect(() => allocateByWeights(100.5, [10_000])).toThrow(RangeError);
  });
});
