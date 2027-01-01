'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { formatCents, type Currency } from '@/lib/money';

export interface FiscalSettingsLite {
  ruc: string;
  legal_name: string;
  itbms_bps: number;
  enabled: boolean;
}

export interface ChargeLite {
  id: string;
  folio: string;
  description: string;
  amount_cents: number;
  status: string;
  units: { code?: string } | null;
}

export interface InvoiceLite {
  id: string;
  invoice_number: string;
  doc_type: 'invoice' | 'credit_note';
  status: string;
  cufe: string | null;
  total_cents: number;
  issued_at: string;
  paid_at: string | null;
  charge_id: string | null;
  parent_invoice_id: string | null;
  error_message: string | null;
  receptor_name: string | null;
}

const STATUS_LABELS: Record<string, string> = {
  draft: 'Borrador',
  sent: 'Enviada',
  authorized: 'Autorizada',
  rejected: 'Rechazada',
  cancelled: 'Anulada',
};

const CHARGE_STATUS_LABELS: Record<string, string> = {
  open: 'Abierto',
  partial: 'Parcial',
  paid: 'Pagado',
  void: 'Anulado',
};

/** Panel fiscal: ajustes, emisión de facturas, notas de crédito y XML/PDF (US10). */
export function FiscalManager({
  communityId,
  settings,
  charges,
  invoices,
  currency,
}: {
  communityId: string;
  settings: FiscalSettingsLite;
  charges: ChargeLite[];
  invoices: InvoiceLite[];
  currency: Currency;
}) {
  const router = useRouter();
  const [ruc, setRuc] = useState(settings.ruc);
  const [legalName, setLegalName] = useState(settings.legal_name);
  const [itbmsBps, setItbmsBps] = useState(String(settings.itbms_bps));
  const [enabled, setEnabled] = useState(settings.enabled);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const invoicedChargeIds = new Set(
    invoices.filter((invoice) => invoice.doc_type === 'invoice' && invoice.charge_id).map((invoice) => invoice.charge_id as string),
  );

  async function saveSettings(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy('settings');
    setMessage(null);
    setError(null);
    try {
      const response = await fetch(`/api/communities/${communityId}/fiscal-settings`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ruc: ruc.trim(),
          legal_name: legalName.trim(),
          itbms_bps: Number(itbmsBps || 0),
          enabled,
        }),
      });
      const data = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!response.ok) {
        setError(data?.error?.message ?? 'No se pudo guardar la configuración fiscal');
        return;
      }
      setMessage('Configuración fiscal guardada.');
      router.refresh();
    } catch {
      setError('Error de red al guardar');
    } finally {
      setBusy(null);
    }
  }

  async function issueInvoice(chargeId: string) {
    setBusy(`invoice:${chargeId}`);
    setMessage(null);
    setError(null);
    try {
      const response = await fetch(`/api/communities/${communityId}/fiscal-invoices`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ charge_id: chargeId }),
      });
      const data = (await response.json().catch(() => null)) as
        | { invoice?: InvoiceLite; error?: { message?: string } }
        | null;
      if (!response.ok) {
        setError(data?.error?.message ?? 'No se pudo emitir la factura');
        return;
      }
      setMessage(
        data?.invoice?.status === 'authorized'
          ? `Factura ${data.invoice.invoice_number} autorizada por el PAC.`
          : `Factura ${data?.invoice?.invoice_number ?? ''} rechazada: ${data?.invoice?.error_message ?? 'revisa los datos'}`,
      );
      router.refresh();
    } catch {
      setError('Error de red al emitir la factura');
    } finally {
      setBusy(null);
    }
  }

  async function issueCreditNote(invoiceId: string) {
    setBusy(`credit:${invoiceId}`);
    setMessage(null);
    setError(null);
    try {
      const response = await fetch(`/api/fiscal-invoices/${invoiceId}/credit-note`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reason: 'Nota de crédito solicitada desde el panel' }),
      });
      const data = (await response.json().catch(() => null)) as
        | { invoice?: InvoiceLite; error?: { message?: string } }
        | null;
      if (!response.ok) {
        setError(data?.error?.message ?? 'No se pudo emitir la nota de crédito');
        return;
      }
      setMessage(`Nota de crédito ${data?.invoice?.invoice_number ?? ''} emitida.`);
      router.refresh();
    } catch {
      setError('Error de red al emitir la nota de crédito');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mt-5 space-y-6">
      <form onSubmit={saveSettings} className="rounded-lg border border-line px-3 py-3" data-testid="fiscal-settings-form">
        <p className="text-sm font-semibold text-foreground">Datos del emisor (SFEP)</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs text-muted">
            RUC
            <input
              value={ruc}
              onChange={(event) => setRuc(event.target.value)}
              data-testid="fiscal-ruc-input"
              placeholder="8-123-456"
              className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-foreground"
            />
          </label>
          <label className="text-xs text-muted sm:col-span-2">
            Razón social
            <input
              value={legalName}
              onChange={(event) => setLegalName(event.target.value)}
              data-testid="fiscal-legal-name-input"
              placeholder="PH Costa del Saber"
              className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-foreground"
            />
          </label>
          <label className="text-xs text-muted">
            ITBMS (bps, 0 = exento)
            <input
              value={itbmsBps}
              onChange={(event) => setItbmsBps(event.target.value)}
              data-testid="fiscal-itbms-input"
              type="number"
              min={0}
              max={2000}
              className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-foreground"
            />
          </label>
        </div>
        <label className="mt-2 flex items-center gap-2 text-xs text-foreground">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
            data-testid="fiscal-enabled-checkbox"
          />
          Facturación electrónica activa (emite facturas vía PAC)
        </label>
        <div className="mt-2 flex items-center gap-3">
          <button
            type="submit"
            disabled={busy === 'settings'}
            data-testid="fiscal-save-button"
            className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
          >
            {busy === 'settings' ? 'Guardando…' : 'Guardar configuración'}
          </button>
          {message ? (
            <span className="text-xs text-mint" data-testid="fiscal-message">
              {message}
            </span>
          ) : null}
          {error ? (
            <span className="text-xs text-coral" data-testid="fiscal-error">
              {error}
            </span>
          ) : null}
        </div>
      </form>

      <section>
        <h2 className="font-serif text-xl tracking-tight">Cargos recientes</h2>
        <div className="mt-2 overflow-x-auto rounded-lg border border-line" tabIndex={0}>
          <table className="w-full text-left text-sm" data-testid="fiscal-charges-table">
            <thead className="bg-surface/70 text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-3 py-2">Folio</th>
                <th className="px-3 py-2">Unidad</th>
                <th className="px-3 py-2">Descripción</th>
                <th className="px-3 py-2 text-right">Monto</th>
                <th className="px-3 py-2">Estado</th>
                <th className="px-3 py-2">Factura</th>
              </tr>
            </thead>
            <tbody>
              {charges.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-3 text-sm text-muted">
                    Sin cargos en esta PH.
                  </td>
                </tr>
              ) : (
                charges.map((charge) => (
                  <tr key={charge.id} className="border-t border-line/70" data-testid="fiscal-charge-row" data-charge-id={charge.id}>
                    <td className="px-3 py-2 font-mono text-xs">{charge.folio}</td>
                    <td className="px-3 py-2 text-xs">{charge.units?.code ?? '—'}</td>
                    <td className="max-w-[220px] px-3 py-2 text-xs">{charge.description}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatCents(charge.amount_cents, currency)}</td>
                    <td className="px-3 py-2 text-xs">{CHARGE_STATUS_LABELS[charge.status] ?? charge.status}</td>
                    <td className="px-3 py-2">
                      {invoicedChargeIds.has(charge.id) ? (
                        <span className="text-xs text-muted">Emitida</span>
                      ) : charge.status === 'void' ? (
                        <span className="text-xs text-muted">—</span>
                      ) : (
                        <button
                          type="button"
                          disabled={busy === `invoice:${charge.id}`}
                          onClick={() => void issueInvoice(charge.id)}
                          data-testid="issue-invoice-button"
                          className="rounded-md border border-primary px-2 py-1 text-xs font-semibold text-primary hover:bg-primary/10 disabled:opacity-50"
                        >
                          {busy === `invoice:${charge.id}` ? 'Emitiendo…' : 'Emitir factura'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="font-serif text-xl tracking-tight">Documentos fiscales</h2>
        {invoices.length === 0 ? (
          <p className="mt-2 text-sm text-muted" data-testid="fiscal-invoices-empty">
            Aún no se han emitido facturas electrónicas.
          </p>
        ) : (
          <div className="mt-2 overflow-x-auto rounded-lg border border-line" tabIndex={0}>
            <table className="w-full text-left text-sm" data-testid="fiscal-invoices-table">
              <thead className="bg-surface/70 text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-3 py-2">Número</th>
                  <th className="px-3 py-2">Tipo</th>
                  <th className="px-3 py-2">Receptor</th>
                  <th className="px-3 py-2 text-right">Total</th>
                  <th className="px-3 py-2">Estado</th>
                  <th className="px-3 py-2">CUFE</th>
                  <th className="px-3 py-2">Documentos</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((invoice) => (
                  <tr
                    key={invoice.id}
                    className="border-t border-line/70 align-top"
                    data-testid="fiscal-invoice-row"
                    data-invoice-id={invoice.id}
                    data-status={invoice.status}
                    data-doc-type={invoice.doc_type}
                  >
                    <td className="px-3 py-2 font-mono text-xs">{invoice.invoice_number}</td>
                    <td className="px-3 py-2 text-xs">{invoice.doc_type === 'credit_note' ? 'Nota de crédito' : 'Factura'}</td>
                    <td className="px-3 py-2 text-xs">{invoice.receptor_name ?? '—'}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatCents(invoice.total_cents, currency)}</td>
                    <td className="px-3 py-2 text-xs">
                      {STATUS_LABELS[invoice.status] ?? invoice.status}
                      {invoice.paid_at ? ' · Pagada' : ''}
                      {invoice.error_message ? (
                        <span className="block text-coral" data-testid="fiscal-invoice-error">
                          {invoice.error_message}
                        </span>
                      ) : null}
                    </td>
                    <td className="max-w-[180px] break-all px-3 py-2 font-mono text-[10px] text-muted">
                      {invoice.cufe ?? '—'}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-2 text-xs">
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
                        {invoice.doc_type === 'invoice' && invoice.status === 'authorized' && !invoice.parent_invoice_id ? (
                          <button
                            type="button"
                            disabled={busy === `credit:${invoice.id}`}
                            onClick={() => void issueCreditNote(invoice.id)}
                            data-testid="credit-note-button"
                            className="rounded-md border border-line px-2 py-0.5 text-[11px] font-semibold text-foreground hover:bg-primary/10 disabled:opacity-50"
                          >
                            {busy === `credit:${invoice.id}` ? '…' : 'Nota de crédito'}
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
