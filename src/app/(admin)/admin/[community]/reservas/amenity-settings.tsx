'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

export interface AmenitySettingsProps {
  communityId: string;
  amenity: {
    id: string;
    name: string;
    fee_cents: number | string;
    advance_hours: number;
    cancellation_hours: number;
    max_hours: number;
    refund_policy: string;
  };
}

function centsToInput(cents: number | string): string {
  const value = Number(cents);
  return `${Math.floor(value / 100)}.${String(value % 100).padStart(2, '0')}`;
}

function inputToCents(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  const match = cleaned.match(/^(\d+)(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

/** Reglas y tarifa de un área común (US8 / FR-044). */
export function AmenitySettingsForm({ communityId, amenity }: AmenitySettingsProps) {
  const router = useRouter();
  const [name, setName] = useState(amenity.name);
  const [fee, setFee] = useState(centsToInput(amenity.fee_cents));
  const [advanceHours, setAdvanceHours] = useState(String(amenity.advance_hours));
  const [cancellationHours, setCancellationHours] = useState(String(amenity.cancellation_hours));
  const [maxHours, setMaxHours] = useState(String(amenity.max_hours));
  const [refundPolicy, setRefundPolicy] = useState(amenity.refund_policy);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    setError(null);
    const feeCents = inputToCents(fee);
    if (feeCents === null) {
      setError('Tarifa inválida (usa por ejemplo 50.00)');
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(`/api/communities/${communityId}/amenities/${amenity.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          fee_cents: feeCents,
          advance_hours: Number(advanceHours),
          cancellation_hours: Number(cancellationHours),
          max_hours: Number(maxHours),
          refund_policy: refundPolicy,
        }),
      });
      const data = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!response.ok) {
        setError(data?.error?.message ?? 'No se pudo guardar el área común');
        return;
      }
      setMessage('Reglas guardadas.');
      router.refresh();
    } catch {
      setError('Error de red al guardar');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="rounded-lg border border-line px-3 py-3" data-testid="amenity-form" data-amenity-id={amenity.id}>
      <p className="text-sm font-semibold text-foreground">{amenity.name}</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
        <label className="text-xs text-muted">
          Nombre
          <input value={name} onChange={(event) => setName(event.target.value)} data-testid="amenity-name-input" className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1 text-sm text-foreground" />
        </label>
        <label className="text-xs text-muted">
          Tarifa (US$)
          <input value={fee} onChange={(event) => setFee(event.target.value)} data-testid="amenity-fee-input" inputMode="decimal" className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1 text-sm text-foreground" />
        </label>
        <label className="text-xs text-muted">
          Anticipación (h)
          <input value={advanceHours} onChange={(event) => setAdvanceHours(event.target.value)} data-testid="amenity-advance-input" type="number" min={0} className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1 text-sm text-foreground" />
        </label>
        <label className="text-xs text-muted">
          Cancelación (h antes)
          <input value={cancellationHours} onChange={(event) => setCancellationHours(event.target.value)} data-testid="amenity-cancel-hours-input" type="number" min={0} className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1 text-sm text-foreground" />
        </label>
        <label className="text-xs text-muted">
          Máx. horas
          <input value={maxHours} onChange={(event) => setMaxHours(event.target.value)} data-testid="amenity-max-hours-input" type="number" min={1} max={12} className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1 text-sm text-foreground" />
        </label>
        <label className="text-xs text-muted">
          Devolución
          <select value={refundPolicy} onChange={(event) => setRefundPolicy(event.target.value)} data-testid="amenity-refund-select" className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1 text-sm text-foreground">
            <option value="credit">Saldo a favor</option>
            <option value="none">Sin devolución</option>
          </select>
        </label>
      </div>
      <div className="mt-2 flex items-center gap-3">
        <button type="submit" disabled={busy} data-testid="amenity-save-button" className="rounded-md bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground disabled:opacity-50">
          {busy ? 'Guardando…' : 'Guardar reglas'}
        </button>
        {message ? <span className="text-xs text-mint" data-testid="amenity-message">{message}</span> : null}
        {error ? <span className="text-xs text-coral" data-testid="amenity-error">{error}</span> : null}
      </div>
    </form>
  );
}
