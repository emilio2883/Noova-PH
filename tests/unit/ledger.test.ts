import { describe, expect, it } from 'vitest';
import {
  InMemoryLedger,
  LedgerNotFoundError,
  LedgerValidationError,
  validateEntries,
  type LedgerEntryInput,
} from '@/modules/ledger/ledger';

const chargeEntries: LedgerEntryInput[] = [
  { accountId: '1100-cartera', unitId: 'u-101', debitCents: 18_500, creditCents: 0, memo: 'Cuota nov' },
  { accountId: '4000-cuotas', debitCents: 0, creditCents: 18_500, memo: 'Cuota nov' },
];

const paymentEntries: LedgerEntryInput[] = [
  { accountId: '1010-banco', debitCents: 10_000, creditCents: 0 },
  { accountId: '1100-cartera', unitId: 'u-101', debitCents: 0, creditCents: 10_000 },
];

describe('ledger — reglas de doble entrada', () => {
  it('acepta una transacción balanceada', () => {
    expect(validateEntries(chargeEntries)).toEqual({ debitsCents: 18_500, creditsCents: 18_500 });
  });

  it('rechaza transacciones desbalanceadas', () => {
    const entries: LedgerEntryInput[] = [
      { accountId: 'a', debitCents: 100, creditCents: 0 },
      { accountId: 'b', debitCents: 0, creditCents: 99 },
    ];
    expect(() => validateEntries(entries)).toThrow(LedgerValidationError);
  });

  it('rechaza asientos con débito y crédito a la vez, en cero o negativos', () => {
    expect(() =>
      validateEntries([
        { accountId: 'a', debitCents: 100, creditCents: 100 },
        { accountId: 'b', debitCents: 0, creditCents: 0 },
      ]),
    ).toThrow(LedgerValidationError);
    expect(() =>
      validateEntries([
        { accountId: 'a', debitCents: -100, creditCents: 0 },
        { accountId: 'b', debitCents: 0, creditCents: -100 },
      ]),
    ).toThrow(LedgerValidationError);
    expect(() => validateEntries([{ accountId: 'a', debitCents: 1.5, creditCents: 0 }])).toThrow(
      LedgerValidationError,
    );
  });

  it('requiere al menos dos asientos y accountId', () => {
    expect(() => validateEntries([{ accountId: 'a', debitCents: 100, creditCents: 0 }])).toThrow(
      LedgerValidationError,
    );
    expect(() =>
      validateEntries([
        { accountId: '', debitCents: 100, creditCents: 0 },
        { accountId: 'b', debitCents: 0, creditCents: 100 },
      ]),
    ).toThrow(LedgerValidationError);
  });

  it('publica, deriva saldos y aisla por comunidad', () => {
    const ledger = new InMemoryLedger();
    const charge = ledger.post({
      communityId: 'c1',
      kind: 'charge',
      idempotencyKey: 'nov-2026:u-101',
      entries: chargeEntries,
    });
    expect(charge.replayed).toBe(false);
    expect(ledger.balanceForUnit('c1', 'u-101')).toBe(18_500);
    expect(ledger.balanceForUnit('c1', 'u-102')).toBe(0);
    expect(ledger.balanceForUnit('c2', 'u-101')).toBe(0);

    ledger.post({
      communityId: 'c1',
      kind: 'payment',
      idempotencyKey: 'pay-1',
      entries: paymentEntries,
    });
    expect(ledger.balanceForUnit('c1', 'u-101')).toBe(8_500);
    expect(ledger.accountBalance('1100-cartera')).toBe(8_500);
    expect(ledger.accountBalance('1010-banco')).toBe(10_000);
    expect(ledger.unitBalances('c1')).toEqual(new Map([['u-101', 8_500]]));
    expect(ledger.list('c1')).toHaveLength(2);
    expect(ledger.list('c2')).toHaveLength(0);
  });

  it('es idempotente por (communityId, idempotencyKey)', () => {
    const ledger = new InMemoryLedger();
    const first = ledger.post({
      communityId: 'c1',
      kind: 'charge',
      idempotencyKey: 'nov-2026:u-101',
      entries: chargeEntries,
    });
    const second = ledger.post({
      communityId: 'c1',
      kind: 'charge',
      idempotencyKey: 'nov-2026:u-101',
      entries: chargeEntries,
    });
    expect(second.replayed).toBe(true);
    expect(second.transaction.id).toBe(first.transaction.id);
    expect(ledger.list('c1')).toHaveLength(1);
    expect(ledger.balanceForUnit('c1', 'u-101')).toBe(18_500);

    // La misma clave en otra comunidad es una transacción distinta.
    const other = ledger.post({
      communityId: 'c2',
      kind: 'charge',
      idempotencyKey: 'nov-2026:u-101',
      entries: chargeEntries,
    });
    expect(other.replayed).toBe(false);
    expect(other.transaction.id).not.toBe(first.transaction.id);
  });

  it('los asientos son inmutables', () => {
    const ledger = new InMemoryLedger();
    const { transaction } = ledger.post({
      communityId: 'c1',
      kind: 'charge',
      idempotencyKey: 'k-inmutable',
      entries: chargeEntries,
    });
    expect(Object.isFrozen(transaction)).toBe(true);
    expect(Object.isFrozen(transaction.entries)).toBe(true);
    const entry = transaction.entries[0];
    expect(entry).toBeDefined();
    expect(Object.isFrozen(entry)).toBe(true);
    expect(() => {
      if (entry) (entry as { debitCents: number }).debitCents = 1;
    }).toThrow(TypeError);
  });

  it('revierte por contrapartida sin borrar la transacción original', () => {
    const ledger = new InMemoryLedger();
    const charge = ledger.post({
      communityId: 'c1',
      kind: 'charge',
      idempotencyKey: 'cargo-1',
      entries: chargeEntries,
    });
    const reversal = ledger.reverse(charge.transaction.id, 'rev-cargo-1', 'cargo duplicado');
    expect(reversal.replayed).toBe(false);
    expect(reversal.transaction.kind).toBe('adjustment');
    expect(reversal.transaction.metadata).toMatchObject({ reverses: charge.transaction.id });
    expect(ledger.balanceForUnit('c1', 'u-101')).toBe(0);
    expect(ledger.get(charge.transaction.id)).toBeDefined();
    expect(ledger.list('c1')).toHaveLength(2);

    const replay = ledger.reverse(charge.transaction.id, 'rev-cargo-1', 'cargo duplicado');
    expect(replay.replayed).toBe(true);
    expect(ledger.list('c1')).toHaveLength(2);
  });

  it('falla al revertir una transacción inexistente', () => {
    const ledger = new InMemoryLedger();
    expect(() => ledger.reverse('no-existe', 'k', 'motivo')).toThrow(LedgerNotFoundError);
  });
});
