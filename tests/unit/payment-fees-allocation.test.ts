import { describe, expect, it } from 'vitest';
import { DomainValidationError } from '@/lib/errors';
import {
  allocatePaymentFifo,
  chargeRemainingCents,
  chargeStatusFor,
  outstandingCents,
  sortChargesFifo,
  type OpenCharge,
} from '@/modules/payments/allocation';
import {
  computeFee,
  feeBpsFor,
  feeForProvider,
  validateFeePayer,
  validateOnlineMethod,
} from '@/modules/payments/fees';

function charge(overrides: Partial<OpenCharge> & { id: string }): OpenCharge {
  return {
    dueDate: '2026-01-10',
    createdAt: '2026-01-02T12:00:00.000Z',
    amountCents: 10_000,
    paidCents: 0,
    status: 'open',
    ...overrides,
  };
}

describe('fees — comisión del PSP y quién la paga', () => {
  it('calcula comisión half-up y desglose según fee_payer', () => {
    const community = computeFee(10_100, 250, 'community');
    expect(community).toEqual({
      amountCents: 10_100,
      feeCents: 253,
      chargeCents: 10_100,
      netCents: 9_847,
      feePayer: 'community',
      feeBps: 250,
    });

    const resident = computeFee(10_100, 250, 'resident');
    expect(resident).toEqual({
      amountCents: 10_100,
      feeCents: 253,
      chargeCents: 10_353,
      netCents: 10_100,
      feePayer: 'resident',
      feeBps: 250,
    });

    expect(computeFee(10_000, 0, 'community')).toMatchObject({ feeCents: 0, netCents: 10_000 });
  });

  it('rechaza montos, tasas y pagadores inválidos', () => {
    expect(() => computeFee(0, 250, 'community')).toThrow(DomainValidationError);
    expect(() => computeFee(-5, 250, 'community')).toThrow(DomainValidationError);
    expect(() => computeFee(10.5, 250, 'community')).toThrow(DomainValidationError);
    expect(() => computeFee(1_000, -1, 'community')).toThrow(DomainValidationError);
    expect(() => computeFee(1_000, 5_001, 'community')).toThrow(DomainValidationError);
    expect(() => computeFee(1_000, 250, 'psp' as 'community')).toThrow(DomainValidationError);
    expect(() => computeFee(1, 5_000, 'community')).toThrow(/demasiado bajo/);
  });

  it('resuelve comisiones por proveedor y método', () => {
    expect(feeBpsFor('mock', 'yappy')).toBe(250);
    expect(feeBpsFor('mock', 'card')).toBe(290);
    expect(feeBpsFor('yappy', 'yappy')).toBe(250);
    expect(feeBpsFor('paguelofacil', 'ach')).toBe(150);
    expect(() => feeBpsFor('yappy', 'card')).toThrow(/no soporta/);
    expect(feeForProvider('paguelofacil', 'ach', 10_100, 'community')).toMatchObject({
      feeCents: 152,
      netCents: 9_948,
    });
  });

  it('valida método en línea y fee_payer', () => {
    expect(validateOnlineMethod('yappy')).toBe('yappy');
    expect(validateOnlineMethod('ach')).toBe('ach');
    expect(validateOnlineMethod('card')).toBe('card');
    expect(() => validateOnlineMethod('cash')).toThrow(DomainValidationError);
    expect(validateFeePayer(undefined)).toBe('community');
    expect(validateFeePayer('')).toBe('community');
    expect(validateFeePayer('resident')).toBe('resident');
    expect(() => validateFeePayer('psp')).toThrow(DomainValidationError);
  });
});

describe('allocation — FIFO de pagos y saldo a favor', () => {
  const charges: OpenCharge[] = [
    charge({ id: 'c-feb', dueDate: '2026-02-10', amountCents: 15_150 }),
    charge({ id: 'c-jan', dueDate: '2026-01-10', amountCents: 10_100, paidCents: 2_000, status: 'partial' }),
    charge({ id: 'c-jan-2', dueDate: '2026-01-10', amountCents: 5_000, createdAt: '2026-01-03T12:00:00.000Z' }),
    charge({ id: 'c-paid', dueDate: '2025-12-10', amountCents: 9_000, paidCents: 9_000, status: 'paid' }),
    charge({ id: 'c-void', dueDate: '2025-11-10', amountCents: 9_000, status: 'void' }),
    charge({ id: 'c-future', dueDate: '2026-06-10', amountCents: 4_000 }),
  ];

  it('ordena por vencimiento, creación e id y excluye pagados/anulados', () => {
    expect(sortChargesFifo(charges).map((c) => c.id)).toEqual([
      'c-jan',
      'c-jan-2',
      'c-feb',
      'c-future',
    ]);
    expect(chargeRemainingCents(charges[1] as OpenCharge)).toBe(8_100);
    expect(outstandingCents(charges)).toBe(8_100 + 5_000 + 15_150 + 4_000);
  });

  it('pago parcial: cubre el cargo más antiguo y deja el resto pendiente', () => {
    const result = allocatePaymentFifo(5_000, charges);
    expect(result.allocations).toEqual([{ chargeId: 'c-jan', amountCents: 5_000 }]);
    expect(result.appliedCents).toBe(5_000);
    expect(result.creditCents).toBe(0);
  });

  it('pago que cruza varios cargos y llega al cargo futuro', () => {
    const result = allocatePaymentFifo(35_000, charges);
    expect(result.allocations).toEqual([
      { chargeId: 'c-jan', amountCents: 8_100 },
      { chargeId: 'c-jan-2', amountCents: 5_000 },
      { chargeId: 'c-feb', amountCents: 15_150 },
      { chargeId: 'c-future', amountCents: 4_000 },
    ]);
    expect(result.appliedCents).toBe(32_250);
    expect(result.creditCents).toBe(2_750);
  });

  it('exceso queda como saldo a favor; sin cargos todo es saldo a favor', () => {
    const result = allocatePaymentFifo(50_000, charges);
    expect(result.appliedCents).toBe(32_250);
    expect(result.creditCents).toBe(17_750);
    expect(allocatePaymentFifo(2_500, [])).toEqual({
      allocations: [],
      appliedCents: 0,
      creditCents: 2_500,
    });
  });

  it('rechaza montos inválidos y calcula estado del cargo', () => {
    expect(() => allocatePaymentFifo(0, charges)).toThrow(DomainValidationError);
    expect(() => allocatePaymentFifo(-100, charges)).toThrow(DomainValidationError);
    expect(() => allocatePaymentFifo(10.5, charges)).toThrow(DomainValidationError);
    expect(chargeStatusFor(10_000, 0)).toBe('open');
    expect(chargeStatusFor(10_000, 4_000)).toBe('partial');
    expect(chargeStatusFor(10_000, 10_000)).toBe('paid');
    expect(chargeStatusFor(10_000, 12_000)).toBe('paid');
  });
});
