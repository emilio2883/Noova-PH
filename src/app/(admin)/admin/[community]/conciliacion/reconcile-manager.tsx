'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { formatCents, type Currency } from '@/lib/money';

export type ExistingBankTransaction = {
  id: string;
  date: string;
  description: string;
  amountCents: number;
  reference: string | null;
  matchStatus: string;
  confidence: number | null;
};

type Proposal = {
  transactionId: string;
  status: 'matched' | 'probable' | 'ambiguous' | 'unmatched';
  candidateId: string | null;
  candidateKind: 'payment' | 'expense' | null;
  candidateLabel: string | null;
  confidence: number;
  reason: string;
};

type ImportedTransaction = {
  id: string;
  date: string;
  description: string;
  amountCents: number;
  reference: string | null;
};

type ImportResult = {
  statement: { id: string; file_name: string; rows_imported: number };
  transactions: ImportedTransaction[];
  proposals: Proposal[];
  summary: Record<string, number>;
};

const PROPOSAL_LABELS: Record<Proposal['status'], string> = {
  matched: 'Coincidencia',
  probable: 'Probable',
  ambiguous: 'Ambigua',
  unmatched: 'Sin coincidencia',
};

const MATCH_STATUS_LABELS: Record<string, string> = {
  unmatched: 'Pendiente',
  proposed: 'Propuesta',
  confirmed: 'Conciliado',
  ignored: 'Ignorado',
};

const CSV_PLACEHOLDER = `fecha,descripcion,monto,referencia
2026-01-10,DEPOSITO YAPPY A-101,98.47,ref-1`;

export function ReconcileManager({
  communityId,
  communityName,
  currency,
  canEdit,
  existingTransactions,
}: {
  communityId: string;
  communityName: string;
  currency: Currency;
  canEdit: boolean;
  existingTransactions: ExistingBankTransaction[];
}) {
  const router = useRouter();
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState('extracto.csv');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>({});
  const [confirmBusy, setConfirmBusy] = useState<string | null>(null);

  async function importStatement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    setResult(null);
    setBusy(true);
    try {
      const response = await fetch(`/api/communities/${communityId}/bank-statements`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_name: fileName, csv }),
      });
      const data = (await response.json().catch(() => ({}))) as ImportResult & {
        error?: { message?: string; details?: { errors?: Array<{ line: number; message: string }> } };
      };
      if (!response.ok) {
        const details = data.error?.details?.errors;
        const firstError = details && details.length > 0 ? ` (línea ${details[0]?.line}: ${details[0]?.message})` : '';
        setError(`${data.error?.message ?? 'No se pudo importar el extracto'}${firstError}`);
        return;
      }
      setResult(data);
      setConfirmed({});
      setMessage(
        `Extracto importado: ${data.statement.rows_imported} movimientos. Propuestas: ${
          data.summary.matched ?? 0
        } coincidencias, ${data.summary.probable ?? 0} probables, ${data.summary.ambiguous ?? 0} ambiguas, ${
          data.summary.unmatched ?? 0
        } sin coincidencia.`,
      );
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function confirmMatch(proposal: Proposal, transaction: ImportedTransaction) {
    if (!proposal.candidateId) return;
    setConfirmBusy(transaction.id);
    setError(null);
    try {
      const response = await fetch(
        `/api/communities/${communityId}/reconciliations/${transaction.id}/confirm`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ payment_id: proposal.candidateId }),
        },
      );
      const data = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!response.ok) {
        setError(data.error?.message ?? 'No se pudo confirmar la conciliación');
        return;
      }
      setConfirmed((current) => ({ ...current, [transaction.id]: true }));
      setMessage(
        `Conciliación confirmada: ${transaction.description} ↔ ${proposal.candidateLabel ?? 'pago'}.`,
      );
      router.refresh();
    } finally {
      setConfirmBusy(null);
    }
  }

  const transactionsById = new Map(
    (result?.transactions ?? []).map((transaction) => [transaction.id, transaction]),
  );

  return (
    <div className="mx-auto max-w-5xl">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
        {communityName} · Tesorería
      </p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">Conciliación bancaria</h1>
      <p className="mt-2 text-sm text-muted">
        Importa el extracto del banco (CSV con fecha, descripción, monto y referencia). El sistema
        propone coincidencias contra los pagos registrados y tú confirmas antes de conciliar.
      </p>

      {!canEdit ? (
        <p className="mt-4 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-warn">
          Tu rol es de solo lectura sobre la conciliación.
        </p>
      ) : null}

      <Card className="mt-6">
        <CardTitle>Importar extracto bancario</CardTitle>
        <CardDescription>
          Montos positivos = créditos (pagos recibidos); negativos = débitos. Fechas AAAA-MM-DD o
          DD/MM/AAAA.
        </CardDescription>
        <form className="mt-4 space-y-3" onSubmit={importStatement}>
          <div className="grid gap-3 sm:grid-cols-[220px_1fr]">
            <div>
              <Label htmlFor="reconcile-file">Nombre del archivo</Label>
              <Input
                id="reconcile-file"
                data-testid="reconcile-file-input"
                value={fileName}
                onChange={(event) => setFileName(event.target.value)}
                disabled={!canEdit}
              />
            </div>
            <div>
              <Label htmlFor="reconcile-csv">Contenido CSV</Label>
              <textarea
                id="reconcile-csv"
                data-testid="reconcile-csv-input"
                className="mt-1 h-28 w-full rounded-md border border-line bg-surface px-2.5 py-2 font-mono text-xs text-foreground"
                value={csv}
                onChange={(event) => setCsv(event.target.value)}
                placeholder={CSV_PLACEHOLDER}
                disabled={!canEdit}
                required
              />
            </div>
          </div>
          <Button type="submit" data-testid="reconcile-import-submit" disabled={!canEdit || busy}>
            {busy ? 'Importando…' : 'Importar extracto'}
          </Button>
          {error ? (
            <p className="text-sm text-coral" data-testid="reconcile-error" role="alert">
              {error}
            </p>
          ) : null}
          {message ? (
            <p className="text-sm text-mint" data-testid="reconcile-message" role="status">
              {message}
            </p>
          ) : null}
        </form>
      </Card>

      {result ? (
        <section className="mt-8">
          <h2 className="font-serif text-xl tracking-tight">
            Propuestas de conciliación · {result.statement.file_name}
          </h2>
          <div className="mt-3 overflow-x-auto rounded-lg border border-line" tabIndex={0}>
            <table className="w-full text-left text-sm" data-testid="reconcile-proposals">
              <thead className="bg-surface/70 text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-3 py-2">Fecha</th>
                  <th className="px-3 py-2">Movimiento del banco</th>
                  <th className="px-3 py-2 text-right">Monto</th>
                  <th className="px-3 py-2">Propuesta</th>
                  <th className="px-3 py-2 text-right">Acción</th>
                </tr>
              </thead>
              <tbody>
                {result.proposals.map((proposal, index) => {
                  const transaction = transactionsById.get(proposal.transactionId);
                  if (!transaction) return null;
                  const isConfirmed = Boolean(confirmed[proposal.transactionId]);
                  return (
                    <tr
                      key={proposal.transactionId}
                      className="border-t border-line/70"
                      data-testid="reconcile-proposal-row"
                    >
                      <td className="px-3 py-2 font-mono text-xs">{transaction.date}</td>
                      <td className="px-3 py-2">
                        {transaction.description}
                        {transaction.reference ? (
                          <span className="ml-1 font-mono text-xs text-muted">
                            ({transaction.reference})
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatCents(transaction.amountCents, currency)}
                      </td>
                      <td className="px-3 py-2">
                        <span className="font-semibold">{PROPOSAL_LABELS[proposal.status]}</span>
                        <span className="ml-1 text-xs text-muted">({proposal.confidence} %)</span>
                        <div className="text-xs text-muted">{proposal.reason}</div>
                        {proposal.candidateLabel ? (
                          <div className="text-xs text-foreground">→ {proposal.candidateLabel}</div>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {proposal.candidateId ? (
                          <Button
                            type="button"
                            variant="outline"
                            data-testid={`reconcile-confirm-${index}`}
                            onClick={() => confirmMatch(proposal, transaction)}
                            disabled={!canEdit || isConfirmed || confirmBusy === transaction.id}
                          >
                            {isConfirmed
                              ? 'Conciliado'
                              : confirmBusy === transaction.id
                                ? 'Confirmando…'
                                : 'Confirmar'}
                          </Button>
                        ) : (
                          <span className="text-xs text-muted">Revisar manualmente</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className="mt-8">
        <h2 className="font-serif text-xl tracking-tight">Movimientos bancarios importados</h2>
        {existingTransactions.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Aún no has importado extractos.</p>
        ) : (
          <div className="mt-3 overflow-x-auto rounded-lg border border-line" tabIndex={0}>
            <table className="w-full text-left text-sm" data-testid="reconcile-existing">
              <thead className="bg-surface/70 text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-3 py-2">Fecha</th>
                  <th className="px-3 py-2">Descripción</th>
                  <th className="px-3 py-2">Referencia</th>
                  <th className="px-3 py-2 text-right">Monto</th>
                  <th className="px-3 py-2">Estado</th>
                </tr>
              </thead>
              <tbody>
                {existingTransactions.map((row) => (
                  <tr key={row.id} className="border-t border-line/70" data-testid="reconcile-existing-row">
                    <td className="px-3 py-2 font-mono text-xs">{row.date}</td>
                    <td className="px-3 py-2">{row.description}</td>
                    <td className="px-3 py-2 font-mono text-xs">{row.reference ?? '—'}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatCents(row.amountCents, currency)}
                    </td>
                    <td className="px-3 py-2">{MATCH_STATUS_LABELS[row.matchStatus] ?? row.matchStatus}</td>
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
