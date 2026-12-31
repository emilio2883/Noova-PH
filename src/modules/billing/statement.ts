/**
 * Estado de cuenta por unidad (US2 / FR-020): saldo inicial, movimientos y
 * saldo final derivados del libro mayor. El saldo es siempre Σ débitos − Σ créditos
 * de los asientos de la unidad (Art. II), nunca un campo editable.
 */
import { DomainValidationError } from '@/lib/errors';
import type { Currency } from '@/lib/money';
import { PANAMA_TIMEZONE, assertIsoDate } from '@/modules/billing/late-fees';

const TXN_KIND_LABELS: Record<string, string> = {
  charge: 'Cargo',
  payment: 'Pago',
  late_fee: 'Recargo por mora',
  credit_note: 'Nota de crédito',
  adjustment: 'Ajuste',
  expense: 'Gasto',
  transfer: 'Transferencia',
  payout: 'Pago a proveedor',
};

export interface StatementEntryInput {
  id: string;
  transactionId: string;
  debitCents: number;
  creditCents: number;
  memo: string | null;
  createdAt: string;
  transactionKind: string;
  transactionMetadata?: Record<string, unknown> | null;
}

export interface StatementChargeInput {
  id: string;
  folio: string;
  description: string;
  kind: string;
  amountCents: number;
  dueDate: string;
  status: string;
}

export interface StatementLine {
  date: string;
  description: string;
  kind: string;
  reference: string | null;
  amountCents: number;
  balanceCents: number;
  transactionId: string;
}

export interface UnitStatement {
  unitId: string;
  unitCode: string;
  communityName: string;
  currency: Currency;
  from: string;
  to: string;
  openingBalanceCents: number;
  closingBalanceCents: number;
  totalChargesCents: number;
  totalCreditsCents: number;
  lines: StatementLine[];
}

export function dateInPanama(isoTimestamp: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: PANAMA_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(isoTimestamp));
}

export function validateStatementRange(from: string, to: string): { from: string; to: string } {
  assertIsoDate(from, 'from');
  assertIsoDate(to, 'to');
  if (from > to) {
    throw new DomainValidationError('from', 'La fecha inicial no puede ser posterior a la final');
  }
  return { from, to };
}

export interface BuildStatementInput {
  unitId: string;
  unitCode: string;
  communityName: string;
  currency: Currency;
  from: string;
  to: string;
  entries: readonly StatementEntryInput[];
  charges: readonly StatementChargeInput[];
}

export function buildUnitStatement(input: BuildStatementInput): UnitStatement {
  const { from, to } = validateStatementRange(input.from, input.to);
  const chargesById = new Map(input.charges.map((charge) => [charge.id, charge]));

  type Aggregated = {
    transactionId: string;
    date: string;
    kind: string;
    amountCents: number;
    description: string;
    reference: string | null;
  };
  const byTransaction = new Map<string, Aggregated>();

  for (const entry of input.entries) {
    const existing = byTransaction.get(entry.transactionId);
    const net = entry.debitCents - entry.creditCents;
    const date = dateInPanama(entry.createdAt);
    if (existing) {
      existing.amountCents += net;
      continue;
    }
    const chargeId =
      typeof entry.transactionMetadata?.charge_id === 'string'
        ? entry.transactionMetadata.charge_id
        : null;
    const charge = chargeId ? chargesById.get(chargeId) : undefined;
    const description =
      charge?.description ?? TXN_KIND_LABELS[entry.transactionKind] ?? entry.transactionKind;
    byTransaction.set(entry.transactionId, {
      transactionId: entry.transactionId,
      date,
      kind: entry.transactionKind,
      amountCents: net,
      description,
      reference: charge?.folio ?? null,
    });
  }

  const transactions = [...byTransaction.values()]
    .filter((txn) => txn.amountCents !== 0)
    .sort((a, b) => a.date.localeCompare(b.date) || a.transactionId.localeCompare(b.transactionId));

  let openingBalanceCents = 0;
  const inRange: Aggregated[] = [];
  for (const txn of transactions) {
    if (txn.date < from) {
      openingBalanceCents += txn.amountCents;
    } else if (txn.date <= to) {
      inRange.push(txn);
    }
  }

  let running = openingBalanceCents;
  let totalChargesCents = 0;
  let totalCreditsCents = 0;
  const lines: StatementLine[] = inRange.map((txn) => {
    running += txn.amountCents;
    if (txn.amountCents > 0) totalChargesCents += txn.amountCents;
    else totalCreditsCents += -txn.amountCents;
    return {
      date: txn.date,
      description: txn.description,
      kind: txn.kind,
      reference: txn.reference,
      amountCents: txn.amountCents,
      balanceCents: running,
      transactionId: txn.transactionId,
    };
  });

  return {
    unitId: input.unitId,
    unitCode: input.unitCode,
    communityName: input.communityName,
    currency: input.currency,
    from,
    to,
    openingBalanceCents,
    closingBalanceCents: running,
    totalChargesCents,
    totalCreditsCents,
    lines,
  };
}

/** Ventana por defecto: del 1 de enero del año en curso a la fecha de hoy (Panamá). */
export function defaultStatementRange(todayIso: string): { from: string; to: string } {
  assertIsoDate(todayIso, 'today');
  return { from: `${todayIso.slice(0, 4)}-01-01`, to: todayIso };
}
