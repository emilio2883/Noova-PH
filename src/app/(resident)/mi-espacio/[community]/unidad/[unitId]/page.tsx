import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { loadUnitStatement } from '@/lib/api/statement-data';
import { formatCents } from '@/lib/money';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { todayInPanama } from '@/modules/billing/late-fees';
import { defaultStatementRange, validateStatementRange } from '@/modules/billing/statement';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function StatementPage({
  params,
  searchParams,
}: {
  params: Promise<{ community: string; unitId: string }>;
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const { community, unitId } = await params;
  const query = await searchParams;

  if (!isSupabaseConfigured()) {
    return (
      <main className="mx-auto max-w-2xl px-5 py-10">
        <h1 className="font-serif text-3xl tracking-tight">Estado de cuenta</h1>
        <p className="mt-2 text-sm text-muted">Modo demostración: Supabase no está configurado.</p>
      </main>
    );
  }
  if (!UUID_RE.test(community) || !UUID_RE.test(unitId)) notFound();

  const supabase = await createSupabaseServerClient();
  if (!supabase) notFound();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/mi-espacio/${community}/unidad/${unitId}`)}`);

  const defaultRange = defaultStatementRange(todayInPanama());
  let from = query.from?.trim() || defaultRange.from;
  let to = query.to?.trim() || defaultRange.to;
  let rangeError: string | null = null;
  try {
    const valid = validateStatementRange(from, to);
    from = valid.from;
    to = valid.to;
  } catch (error) {
    rangeError = error instanceof Error ? error.message : 'Rango de fechas inválido';
    from = defaultRange.from;
    to = defaultRange.to;
  }

  const statement = await loadUnitStatement(supabase, unitId, from, to, community);
  if (!statement) notFound();

  // Documentos fiscales de la unidad (US10): la RLS limita al residente a sus unidades.
  const { data: invoicesData } = await supabase
    .from('fiscal_invoices')
    .select('id, invoice_number, doc_type, status, total_cents, issued_at, cufe, paid_at')
    .eq('community_id', community)
    .eq('unit_id', unitId)
    .order('created_at', { ascending: false })
    .limit(20);
  const { data: vehiclesData } = await supabase
    .from('vehicles')
    .select('id, plate, kind, parking_spot, color')
    .eq('community_id', community)
    .eq('unit_id', unitId)
    .order('created_at', { ascending: true });
  const vehicles = (vehiclesData ?? []) as unknown as Array<{
    id: string;
    plate: string;
    kind: string;
    parking_spot: string | null;
    color: string | null;
  }>;
  const invoices = (invoicesData ?? []) as unknown as Array<{
    id: string;
    invoice_number: string;
    doc_type: string;
    status: string;
    total_cents: number | string;
    issued_at: string;
    cufe: string | null;
    paid_at: string | null;
  }>;

  return (
    <main className="mx-auto max-w-3xl px-5 py-10">
      <Link
        href={`/mi-espacio/${community}`}
        className="text-sm font-semibold text-primary hover:underline"
      >
        ← Volver a mi espacio
      </Link>
      <p className="mt-4 font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
        {statement.communityName} · Estado de cuenta
      </p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">Unidad {statement.unitCode}</h1>
      <p className="mt-1 text-sm text-muted">
        Período {statement.from} al {statement.to} · Los saldos se derivan del libro mayor.
      </p>

      <div className="mt-3 flex flex-wrap gap-4 text-sm">
        <Link
          href={`/mi-espacio/${community}/pagar/${unitId}`}
          className="font-semibold text-primary hover:underline"
          data-testid="statement-pay-link"
        >
          Pagar en línea →
        </Link>
      </div>

      <div className="mt-5 grid gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-line bg-surface/60 px-4 py-3">
          <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted">Saldo inicial</p>
          <p className="mt-1 text-lg font-bold tabular-nums" data-testid="statement-opening">
            {formatCents(statement.openingBalanceCents, statement.currency)}
          </p>
        </div>
        <div className="rounded-lg border border-line bg-surface/60 px-4 py-3">
          <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted">Cargos</p>
          <p className="mt-1 text-lg font-bold tabular-nums" data-testid="statement-charges">
            {formatCents(statement.totalChargesCents, statement.currency)}
          </p>
        </div>
        <div className="rounded-lg border border-line bg-surface/60 px-4 py-3">
          <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted">Pagos y créditos</p>
          <p className="mt-1 text-lg font-bold tabular-nums" data-testid="statement-credits">
            {formatCents(statement.totalCreditsCents, statement.currency)}
          </p>
        </div>
        <div className="rounded-lg border border-primary/50 bg-primary/10 px-4 py-3">
          <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-primary">Saldo final</p>
          <p className="mt-1 text-lg font-bold tabular-nums" data-testid="statement-closing">
            {formatCents(statement.closingBalanceCents, statement.currency)}
          </p>
        </div>
      </div>

      <form method="get" className="mt-5 flex flex-wrap items-end gap-3 rounded-lg border border-line bg-surface/40 px-4 py-3">
        <div>
          <label htmlFor="from" className="block text-xs uppercase tracking-wide text-muted">
            Desde
          </label>
          <input
            id="from"
            name="from"
            type="date"
            defaultValue={from}
            className="mt-1 rounded-md border border-line bg-surface px-2.5 py-1.5 text-sm text-foreground"
          />
        </div>
        <div>
          <label htmlFor="to" className="block text-xs uppercase tracking-wide text-muted">
            Hasta
          </label>
          <input
            id="to"
            name="to"
            type="date"
            defaultValue={to}
            className="mt-1 rounded-md border border-line bg-surface px-2.5 py-1.5 text-sm text-foreground"
          />
        </div>
        <button
          type="submit"
          className="rounded-md border border-line px-3 py-1.5 text-sm font-semibold text-foreground hover:bg-primary/10"
        >
          Actualizar
        </button>
        <a
          href={`/api/units/${unitId}/statement.pdf?from=${from}&to=${to}`}
          className="ml-auto rounded-md bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground hover:opacity-90"
          data-testid="statement-pdf-link"
        >
          Descargar PDF
        </a>
      </form>

      {rangeError ? (
        <p className="mt-3 text-sm text-coral" role="alert">
          {rangeError}
        </p>
      ) : null}

      <div className="mt-5 overflow-x-auto rounded-lg border border-line" tabIndex={0}>
        <table className="w-full text-left text-sm" data-testid="statement-table">
          <thead className="bg-surface/70 text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-3 py-2">Fecha</th>
              <th className="px-3 py-2">Descripción</th>
              <th className="px-3 py-2">Referencia</th>
              <th className="px-3 py-2 text-right">Monto</th>
              <th className="px-3 py-2 text-right">Saldo</th>
            </tr>
          </thead>
          <tbody>
            {statement.lines.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3 py-4 text-sm text-muted">
                  Sin movimientos en el período seleccionado.
                </td>
              </tr>
            ) : (
              statement.lines.map((line) => (
                <tr key={line.transactionId} className="border-t border-line/70" data-testid="statement-line">
                  <td className="px-3 py-2 font-mono text-xs">{line.date}</td>
                  <td className="px-3 py-2">{line.description}</td>
                  <td className="px-3 py-2 font-mono text-xs">{line.reference ?? '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatCents(line.amountCents, statement.currency)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatCents(line.balanceCents, statement.currency)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {invoices.length > 0 ? (
        <section className="mt-6" data-testid="statement-invoices">
          <h2 className="font-serif text-xl tracking-tight">Facturas electrónicas</h2>
          <div className="mt-2 space-y-2">
            {invoices.map((invoice) => (
              <div
                key={invoice.id}
                className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface/50 px-3 py-2"
                data-testid="resident-invoice-row"
                data-invoice-id={invoice.id}
                data-status={invoice.status}
              >
                <span className="font-mono text-xs text-primary">{invoice.invoice_number}</span>
                <span className="text-xs text-muted">
                  {invoice.doc_type === 'credit_note' ? 'Nota de crédito' : 'Factura'} ·{' '}
                  {invoice.issued_at.slice(0, 10)} · {formatCents(Number(invoice.total_cents), statement.currency)}
                </span>
                <span className="text-xs font-semibold text-foreground">
                  {invoice.status === 'authorized' ? 'Autorizada' : invoice.status}
                  {invoice.paid_at ? ' · Pagada' : ''}
                </span>
                <span className="ml-auto flex gap-3 text-xs">
                  <a
                    href={`/api/fiscal-invoices/${invoice.id}/pdf`}
                    target="_blank"
                    rel="noreferrer"
                    data-testid="invoice-pdf-link"
                    className="font-semibold text-primary hover:underline"
                  >
                    PDF
                  </a>
                  {invoice.cufe ? (
                    <a
                      href={`/api/fiscal-invoices/${invoice.id}/xml`}
                      data-testid="invoice-xml-link"
                      className="font-semibold text-primary hover:underline"
                    >
                      XML
                    </a>
                  ) : null}
                </span>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {vehicles.length > 0 ? (
        <section className="mt-6" data-testid="statement-vehicles">
          <h2 className="font-serif text-xl tracking-tight">Vehículos de la unidad</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {vehicles.map((vehicle) => (
              <li key={vehicle.id} className="rounded-lg border border-line bg-surface/50 px-3 py-2" data-testid="statement-vehicle-row">
                <span className="font-mono text-xs text-primary">{vehicle.plate}</span>
                <span className="ml-2 text-xs text-muted">
                  {vehicle.kind}
                  {vehicle.color ? ` · ${vehicle.color}` : ''}
                  {vehicle.parking_spot ? ` · estacionamiento ${vehicle.parking_spot}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}
