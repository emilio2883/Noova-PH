export type LedgerAccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense';

export type LedgerTransactionKind =
  | 'charge'
  | 'payment'
  | 'expense'
  | 'credit_note'
  | 'late_fee'
  | 'adjustment'
  | 'transfer'
  | 'payout';

export interface LedgerEntryInput {
  accountId: string;
  unitId?: string | null;
  debitCents: number;
  creditCents: number;
  memo?: string;
}

export interface LedgerEntry {
  readonly id: string;
  readonly transactionId: string;
  readonly accountId: string;
  readonly unitId: string | null;
  readonly debitCents: number;
  readonly creditCents: number;
  readonly memo: string | null;
}

export interface LedgerTransactionInput {
  id?: string;
  communityId: string;
  kind: LedgerTransactionKind;
  idempotencyKey: string;
  entries: readonly LedgerEntryInput[];
  metadata?: Record<string, unknown>;
  createdAt?: string;
}

export interface LedgerTransaction {
  readonly id: string;
  readonly communityId: string;
  readonly kind: LedgerTransactionKind;
  readonly idempotencyKey: string;
  readonly entries: readonly LedgerEntry[];
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
}

export class LedgerValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LedgerValidationError';
  }
}

export class LedgerNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LedgerNotFoundError';
  }
}

function assertNonNegativeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new LedgerValidationError(`${label} debe ser un entero no negativo (recibido: ${value})`);
  }
}

/**
 * Regla de oro del libro mayor: cada transacción tiene débitos = créditos > 0,
 * cada asiento toca una sola columna (débito o crédito) y los montos son enteros.
 */
export function validateEntries(entries: readonly LedgerEntryInput[]): {
  debitsCents: number;
  creditsCents: number;
} {
  if (entries.length < 2) {
    throw new LedgerValidationError('Una transacción requiere al menos dos asientos');
  }
  let debitsCents = 0;
  let creditsCents = 0;
  for (const [index, entry] of entries.entries()) {
    assertNonNegativeInteger(entry.debitCents, `entries[${index}].debitCents`);
    assertNonNegativeInteger(entry.creditCents, `entries[${index}].creditCents`);
    if (entry.debitCents > 0 && entry.creditCents > 0) {
      throw new LedgerValidationError(`entries[${index}] no puede tener débito y crédito a la vez`);
    }
    if (entry.debitCents === 0 && entry.creditCents === 0) {
      throw new LedgerValidationError(`entries[${index}] debe tener un monto mayor a cero`);
    }
    if (!entry.accountId) {
      throw new LedgerValidationError(`entries[${index}] requiere accountId`);
    }
    debitsCents += entry.debitCents;
    creditsCents += entry.creditCents;
  }
  if (debitsCents !== creditsCents) {
    throw new LedgerValidationError(
      `Transacción desbalanceada: débitos ${debitsCents} ≠ créditos ${creditsCents}`,
    );
  }
  return { debitsCents, creditsCents };
}

/**
 * Implementación en memoria del libro mayor de doble entrada. Sirve como
 * especificación ejecutable del comportamiento que replica `ledger_*` en Postgres:
 * asientos inmutables, idempotencia por (communityId, idempotencyKey), saldos
 * derivados y reversión por contrapartida (nunca borrando).
 */
export class InMemoryLedger {
  readonly #transactions = new Map<string, LedgerTransaction>();
  readonly #byKey = new Map<string, string>();
  #sequence = 0;

  post(input: LedgerTransactionInput): { transaction: LedgerTransaction; replayed: boolean } {
    const key = `${input.communityId}:${input.idempotencyKey}`;
    const existingId = this.#byKey.get(key);
    if (existingId) {
      const existing = this.#transactions.get(existingId);
      if (!existing) throw new Error('Libro mayor inconsistente: transacción no encontrada');
      return { transaction: existing, replayed: true };
    }

    validateEntries(input.entries);
    this.#sequence += 1;
    const id = input.id ?? `ltx_${String(this.#sequence).padStart(6, '0')}`;
    const createdAt = input.createdAt ?? new Date().toISOString();

    const entries: readonly LedgerEntry[] = Object.freeze(
      input.entries.map((entry, index) =>
        Object.freeze({
          id: `${id}_e${index + 1}`,
          transactionId: id,
          accountId: entry.accountId,
          unitId: entry.unitId ?? null,
          debitCents: entry.debitCents,
          creditCents: entry.creditCents,
          memo: entry.memo ?? null,
        }),
      ),
    );

    const transaction: LedgerTransaction = Object.freeze({
      id,
      communityId: input.communityId,
      kind: input.kind,
      idempotencyKey: input.idempotencyKey,
      entries,
      metadata: Object.freeze({ ...(input.metadata ?? {}) }),
      createdAt,
    });

    this.#transactions.set(id, transaction);
    this.#byKey.set(key, id);
    return { transaction, replayed: false };
  }

  get(transactionId: string): LedgerTransaction | undefined {
    return this.#transactions.get(transactionId);
  }

  list(communityId: string): readonly LedgerTransaction[] {
    return [...this.#transactions.values()].filter((txn) => txn.communityId === communityId);
  }

  /** Saldo de una unidad = Σ débitos − Σ créditos de los asientos con su unitId. */
  balanceForUnit(communityId: string, unitId: string): number {
    let balance = 0;
    for (const txn of this.#transactions.values()) {
      if (txn.communityId !== communityId) continue;
      for (const entry of txn.entries) {
        if (entry.unitId !== unitId) continue;
        balance += entry.debitCents - entry.creditCents;
      }
    }
    return balance;
  }

  accountBalance(accountId: string): number {
    let balance = 0;
    for (const txn of this.#transactions.values()) {
      for (const entry of txn.entries) {
        if (entry.accountId !== accountId) continue;
        balance += entry.debitCents - entry.creditCents;
      }
    }
    return balance;
  }

  unitBalances(communityId: string): Map<string, number> {
    const balances = new Map<string, number>();
    for (const txn of this.#transactions.values()) {
      if (txn.communityId !== communityId) continue;
      for (const entry of txn.entries) {
        if (!entry.unitId) continue;
        balances.set(entry.unitId, (balances.get(entry.unitId) ?? 0) + entry.debitCents - entry.creditCents);
      }
    }
    return balances;
  }

  /** Reversión: crea una transacción con débitos y créditos invertidos (nunca edita la original). */
  reverse(
    transactionId: string,
    idempotencyKey: string,
    reason: string,
  ): { transaction: LedgerTransaction; replayed: boolean } {
    const original = this.#transactions.get(transactionId);
    if (!original) throw new LedgerNotFoundError(`Transacción no encontrada: ${transactionId}`);
    return this.post({
      communityId: original.communityId,
      kind: 'adjustment',
      idempotencyKey,
      metadata: { reverses: transactionId, reason },
      entries: original.entries.map((entry) => ({
        accountId: entry.accountId,
        unitId: entry.unitId,
        debitCents: entry.creditCents,
        creditCents: entry.debitCents,
        memo: `Reversión: ${reason}`,
      })),
    });
  }
}
