import type { SupabaseClient } from '@supabase/supabase-js';
import type { Currency } from '@/lib/money';
import {
  buildUnitStatement,
  type StatementChargeInput,
  type StatementEntryInput,
  type UnitStatement,
} from '@/modules/billing/statement';

type UnitRow = {
  id: string;
  code: string;
  community_id: string;
  communities: { name: string; currency: string } | null;
};

type EntryRow = {
  id: string;
  transaction_id: string;
  debit_cents: number | string;
  credit_cents: number | string;
  memo: string | null;
  created_at: string;
  ledger_transactions: { kind: string; metadata: Record<string, unknown> | null } | null;
};

type ChargeRow = {
  id: string;
  folio: string;
  description: string;
  kind: string;
  amount_cents: number | string;
  due_date: string;
  status: string;
};

/**
 * Carga los datos del estado de cuenta de una unidad con RLS (solo devuelve
 * la unidad si el usuario puede verla; si no, null → 404).
 */
export async function loadUnitStatement(
  supabase: SupabaseClient,
  unitId: string,
  from: string,
  to: string,
  communityId?: string,
): Promise<UnitStatement | null> {
  let unitQuery = supabase
    .from('units')
    .select('id, code, community_id, communities(name, currency)')
    .eq('id', unitId);
  if (communityId) unitQuery = unitQuery.eq('community_id', communityId);
  const { data: unitData, error: unitError } = await unitQuery.maybeSingle();
  if (unitError) throw unitError;
  const unit = unitData as unknown as UnitRow | null;
  if (!unit) return null;

  const currency: Currency = unit.communities?.currency === 'PAB' ? 'PAB' : 'USD';

  const [entriesResult, chargesResult] = await Promise.all([
    supabase
      .from('ledger_entries')
      .select(
        'id, transaction_id, debit_cents, credit_cents, memo, created_at, ledger_transactions(kind, metadata)',
      )
      .eq('community_id', unit.community_id)
      .eq('unit_id', unitId)
      .order('created_at', { ascending: true }),
    supabase
      .from('charges')
      .select('id, folio, description, kind, amount_cents, due_date, status')
      .eq('community_id', unit.community_id)
      .eq('unit_id', unitId),
  ]);
  if (entriesResult.error) throw entriesResult.error;
  if (chargesResult.error) throw chargesResult.error;

  const entries: StatementEntryInput[] = ((entriesResult.data ?? []) as unknown as EntryRow[]).map(
    (row) => ({
      id: row.id,
      transactionId: row.transaction_id,
      debitCents: Number(row.debit_cents),
      creditCents: Number(row.credit_cents),
      memo: row.memo,
      createdAt: row.created_at,
      transactionKind: row.ledger_transactions?.kind ?? 'charge',
      transactionMetadata: row.ledger_transactions?.metadata ?? null,
    }),
  );

  const charges: StatementChargeInput[] = ((chargesResult.data ?? []) as unknown as ChargeRow[]).map(
    (row) => ({
      id: row.id,
      folio: row.folio,
      description: row.description,
      kind: row.kind,
      amountCents: Number(row.amount_cents),
      dueDate: row.due_date,
      status: row.status,
    }),
  );

  return buildUnitStatement({
    unitId: unit.id,
    unitCode: unit.code,
    communityName: unit.communities?.name ?? 'Comunidad',
    currency,
    from,
    to,
    entries,
    charges,
  });
}
