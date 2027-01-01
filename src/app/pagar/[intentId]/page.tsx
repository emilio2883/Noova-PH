import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { formatCents, type Currency } from '@/lib/money';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { METHOD_LABELS, type OnlineMethod } from '@/modules/payments/fees';
import { SimulatePayButton } from './simulate-pay-button';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type IntentRow = {
  id: string;
  community_id: string;
  unit_id: string;
  provider: string;
  method: string;
  amount_cents: number | string;
  fee_cents: number | string;
  fee_payer: string;
  charge_cents: number | string;
  net_cents: number | string;
  currency: string;
  status: string;
  provider_ref: string | null;
  checkout_url: string | null;
  qr_data: string | null;
  expires_at: string;
  units: { code: string } | null;
  communities: { name: string } | null;
};

type PaymentRow = {
  id: string;
  paid_at: string;
  receipt_folio: string;
  credit_cents: number | string;
};

type AllocationRow = {
  amount_cents: number | string;
  charges: { folio: string; description: string } | null;
};

export default async function CheckoutPage({ params }: { params: Promise<{ intentId: string }> }) {
  const { intentId } = await params;
  if (!isSupabaseConfigured() || !UUID_RE.test(intentId)) notFound();

  const supabase = await createSupabaseServerClient();
  if (!supabase) notFound();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/pagar/${intentId}`)}`);

  const { data: intentData } = await supabase
    .from('payment_intents')
    .select(
      'id, community_id, unit_id, provider, method, amount_cents, fee_cents, fee_payer, charge_cents, net_cents, currency, status, provider_ref, checkout_url, qr_data, expires_at, units(code), communities(name)',
    )
    .eq('id', intentId)
    .maybeSingle();
  if (!intentData) notFound();
  const intent = intentData as unknown as IntentRow;
  const currency: Currency = intent.currency === 'PAB' ? 'PAB' : 'USD';
  const unitCode = intent.units?.code ?? '—';

  let payment: PaymentRow | null = null;
  let receipt: { id: string; folio: string } | null = null;
  let allocations: Array<{ folio: string; description: string; amountCents: number }> = [];

  if (intent.status === 'succeeded') {
    const { data: paymentData } = await supabase
      .from('payments')
      .select('id, paid_at, receipt_folio, credit_cents')
      .eq('intent_id', intentId)
      .maybeSingle();
    payment = (paymentData as unknown as PaymentRow | null) ?? null;
    if (payment) {
      const [receiptRes, allocationRes] = await Promise.all([
        supabase.from('receipts').select('id, folio').eq('payment_id', payment.id).maybeSingle(),
        supabase
          .from('payment_allocations')
          .select('amount_cents, charges(folio, description)')
          .eq('payment_id', payment.id),
      ]);
      receipt = (receiptRes.data as { id: string; folio: string } | null) ?? null;
      allocations = ((allocationRes.data ?? []) as unknown as AllocationRow[]).map((line) => ({
        folio: line.charges?.folio ?? '—',
        description: line.charges?.description ?? 'Aplicación de pago',
        amountCents: Number(line.amount_cents),
      }));
    }
  }

  const feePayerLabel = intent.fee_payer === 'resident' ? 'la paga el residente' : 'la absorbe la comunidad';

  // FR-025: si el PSP entrega payload QR (p. ej. Yappy), se renderiza en el checkout.
  let qrSvg: string | null = null;
  if (intent.status === 'pending' && intent.qr_data) {
    try {
      const QRCode = (await import('qrcode')).default;
      qrSvg = await QRCode.toString(intent.qr_data, { type: 'svg', margin: 1, width: 200 });
    } catch {
      qrSvg = null;
    }
  }

  return (
    <main className="mx-auto max-w-xl px-5 py-10">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
        {intent.communities?.name ?? 'Comunidad'} · Checkout
      </p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">Pagar unidad {unitCode}</h1>
      <p className="mt-1 text-sm text-muted">
        Método: {METHOD_LABELS[intent.method as OnlineMethod] ?? intent.method} · Proveedor:{' '}
        {intent.provider} {intent.provider_ref ? `· Ref. ${intent.provider_ref}` : ''}
      </p>

      <dl className="mt-5 space-y-2 rounded-lg border border-line bg-surface/50 px-4 py-4 text-sm">
        <div className="flex items-center justify-between">
          <dt className="text-muted">Monto aplicado a tus cargos</dt>
          <dd className="tabular-nums" data-testid="pay-applied">
            {formatCents(Number(intent.amount_cents), currency)}
          </dd>
        </div>
        <div className="flex items-center justify-between">
          <dt className="text-muted">Comisión del PSP ({feePayerLabel})</dt>
          <dd className="tabular-nums" data-testid="pay-fee">
            {formatCents(Number(intent.fee_cents), currency)}
          </dd>
        </div>
        <div className="flex items-center justify-between border-t border-line/70 pt-2 font-semibold">
          <dt>Total a pagar</dt>
          <dd className="tabular-nums" data-testid="pay-total">
            {formatCents(Number(intent.charge_cents), currency)}
          </dd>
        </div>
        <div className="flex items-center justify-between text-xs text-muted">
          <dt>Neto que recibe la comunidad</dt>
          <dd className="tabular-nums" data-testid="pay-net">
            {formatCents(Number(intent.net_cents), currency)}
          </dd>
        </div>
      </dl>

      {intent.status === 'pending' ? (
        <section className="mt-5 rounded-lg border border-line bg-surface/40 px-4 py-4">
          {qrSvg ? (
            <div
              className="mb-3 inline-block rounded-md bg-white p-2"
              data-testid="pay-qr"
              dangerouslySetInnerHTML={{ __html: qrSvg }}
            />
          ) : null}
          {intent.provider === 'mock' ? (
            <>
              <p className="text-sm text-muted">
                Este es el PSP simulado de pruebas. Al pagar se genera un webhook firmado y se
                procesa igual que un pago real (idempotente y con recibo).
              </p>
              <SimulatePayButton intentId={intent.id} />
            </>
          ) : intent.checkout_url ? (
            <a
              href={intent.checkout_url}
              className="inline-block rounded-md bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90"
              data-testid="psp-checkout-link"
            >
              Continuar al PSP →
            </a>
          ) : (
            <p className="text-sm text-muted">El PSP no devolvió un enlace de checkout.</p>
          )}
        </section>
      ) : null}

      {intent.status === 'succeeded' ? (
        <section
          className="mt-5 rounded-lg border border-mint/50 bg-mint/10 px-4 py-4"
          data-testid="pay-success"
        >
          <p className="text-sm font-semibold text-mint">Pago exitoso</p>
          <p className="mt-1 text-sm text-foreground">
            Recibo {payment?.receipt_folio ?? receipt?.folio ?? '—'} · Total pagado{' '}
            {formatCents(Number(intent.charge_cents), currency)}
          </p>
          {receipt ? (
            <div className="mt-3 flex flex-wrap gap-4 text-sm">
              <a
                href={`/api/receipts/${receipt.id}.pdf`}
                className="font-semibold text-primary hover:underline"
                data-testid="receipt-pdf-link"
              >
                Descargar recibo (PDF) →
              </a>
              <Link
                href={`/mi-espacio/${intent.community_id}`}
                className="font-semibold text-primary hover:underline"
                data-testid="pay-back-home"
              >
                Volver a mi espacio →
              </Link>
              <Link
                href={`/mi-espacio/${intent.community_id}/unidad/${intent.unit_id}`}
                className="font-semibold text-primary hover:underline"
                data-testid="pay-statement-link"
              >
                Ver estado de cuenta →
              </Link>
            </div>
          ) : null}
          {allocations.length > 0 ? (
            <div className="mt-4">
              <p className="text-xs uppercase tracking-wide text-muted">Aplicación del pago</p>
              <ul className="mt-2 space-y-1 text-sm">
                {allocations.map((line) => (
                  <li key={line.folio} className="flex justify-between gap-3" data-testid="pay-allocation">
                    <span>
                      {line.description} <span className="font-mono text-xs text-muted">({line.folio})</span>
                    </span>
                    <span className="tabular-nums">{formatCents(line.amountCents, currency)}</span>
                  </li>
                ))}
              </ul>
              {Number(payment?.credit_cents ?? 0) > 0 ? (
                <p className="mt-2 text-xs text-muted">
                  Saldo a favor: {formatCents(Number(payment?.credit_cents ?? 0), currency)}
                </p>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      {intent.status === 'failed' || intent.status === 'expired' || intent.status === 'cancelled' ? (
        <section className="mt-5 rounded-lg border border-coral/50 bg-coral/10 px-4 py-4" data-testid="pay-failed">
          <p className="text-sm font-semibold text-coral">
            {intent.status === 'expired'
              ? 'El intento de pago expiró'
              : 'El pago no se completó'}
          </p>
          <p className="mt-1 text-sm text-muted">
            No se realizó ningún cargo. Puedes reintentar generando un nuevo enlace.
          </p>
          <Link
            href={`/mi-espacio/${intent.community_id}/pagar/${intent.unit_id}`}
            className="mt-3 inline-block font-semibold text-primary hover:underline"
            data-testid="pay-retry-link"
          >
            Reintentar pago →
          </Link>
        </section>
      ) : null}
    </main>
  );
}
