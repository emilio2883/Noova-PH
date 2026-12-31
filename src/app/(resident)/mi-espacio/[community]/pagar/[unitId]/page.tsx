import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { formatCents, type Currency } from '@/lib/money';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { outstandingCents, type OpenCharge } from '@/modules/payments/allocation';
import { PayForm } from './pay-form';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type UnitRow = {
  id: string;
  code: string;
  community_id: string;
  communities: { name: string; currency: string } | null;
};

type ChargeRow = {
  id: string;
  description: string;
  due_date: string;
  created_at: string;
  amount_cents: number | string;
  status: string;
};

export default async function PayUnitPage({
  params,
}: {
  params: Promise<{ community: string; unitId: string }>;
}) {
  const { community, unitId } = await params;

  if (!isSupabaseConfigured() || !UUID_RE.test(community) || !UUID_RE.test(unitId)) notFound();
  const supabase = await createSupabaseServerClient();
  if (!supabase) notFound();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/mi-espacio/${community}/pagar/${unitId}`)}`);

  const { data: unitData } = await supabase
    .from('units')
    .select('id, code, community_id, communities(name, currency)')
    .eq('id', unitId)
    .eq('community_id', community)
    .maybeSingle();
  if (!unitData) notFound();
  const unit = unitData as unknown as UnitRow;
  const currency: Currency = unit.communities?.currency === 'PAB' ? 'PAB' : 'USD';

  const { data: chargeData } = await supabase
    .from('charges')
    .select('id, description, due_date, created_at, amount_cents, status')
    .eq('community_id', community)
    .eq('unit_id', unitId)
    .in('status', ['open', 'partial'])
    .order('due_date', { ascending: true });
  const chargeRows = (chargeData ?? []) as unknown as ChargeRow[];

  const paidByCharge = new Map<string, number>();
  if (chargeRows.length > 0) {
    const { data: allocationData } = await supabase
      .from('payment_allocations')
      .select('charge_id, amount_cents, payments!inner(status)')
      .eq('community_id', community)
      .in('charge_id', chargeRows.map((charge) => charge.id))
      .eq('payments.status', 'succeeded');
    for (const row of (allocationData ?? []) as unknown as Array<{
      charge_id: string;
      amount_cents: number | string;
    }>) {
      paidByCharge.set(row.charge_id, (paidByCharge.get(row.charge_id) ?? 0) + Number(row.amount_cents));
    }
  }

  const openCharges: OpenCharge[] = chargeRows.map((charge) => ({
    id: charge.id,
    dueDate: charge.due_date,
    createdAt: charge.created_at,
    amountCents: Number(charge.amount_cents),
    paidCents: paidByCharge.get(charge.id) ?? 0,
    status: charge.status,
  }));
  const totalCents = outstandingCents(openCharges);
  const items = chargeRows
    .map((charge) => ({
      id: charge.id,
      description: charge.description,
      dueDate: charge.due_date,
      remainingCents: Math.max(0, Number(charge.amount_cents) - (paidByCharge.get(charge.id) ?? 0)),
    }))
    .filter((item) => item.remainingCents > 0);

  return (
    <main className="mx-auto max-w-2xl px-5 py-10">
      <Link
        href={`/mi-espacio/${community}`}
        className="text-sm font-semibold text-primary hover:underline"
      >
        ← Volver a mi espacio
      </Link>
      <p className="mt-4 font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
        {unit.communities?.name ?? 'Mi espacio'} · Pagar en línea
      </p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">Unidad {unit.code}</h1>
      <p className="mt-2 text-sm text-muted">
        Saldo pendiente:{' '}
        <span className="font-semibold text-foreground" data-testid="pay-outstanding">
          {formatCents(totalCents, currency)}
        </span>
      </p>

      {items.length === 0 ? (
        <p
          className="mt-6 rounded-lg border border-line bg-surface/60 px-4 py-4 text-sm text-muted"
          data-testid="pay-no-balance"
        >
          No tienes cargos pendientes. Cuando la administración emita la cuota del mes aparecerá aquí.
        </p>
      ) : (
        <>
          <div className="mt-5 overflow-hidden rounded-lg border border-line">
            <table className="w-full text-left text-sm" data-testid="pay-charges-table">
              <thead className="bg-surface/70 text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-3 py-2">Concepto</th>
                  <th className="px-3 py-2">Vence</th>
                  <th className="px-3 py-2 text-right">Pendiente</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} className="border-t border-line/70">
                    <td className="px-3 py-2">{item.description}</td>
                    <td className="px-3 py-2 font-mono text-xs">{item.dueDate}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatCents(item.remainingCents, currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <PayForm unitId={unitId} currency={currency} totalCents={totalCents} />
        </>
      )}
    </main>
  );
}
