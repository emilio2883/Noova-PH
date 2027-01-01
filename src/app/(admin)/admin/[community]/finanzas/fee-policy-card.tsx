'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/** FR-062: la PH decide si absorbe la comisión del PSP o la traslada al pagador. */
export function FeePolicyCard({
  communityId,
  value,
  canEdit,
}: {
  communityId: string;
  value: 'community' | 'resident';
  canEdit: boolean;
}) {
  const router = useRouter();
  const [feePayer, setFeePayer] = useState<'community' | 'resident'>(value);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const response = await fetch(`/api/communities/${communityId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ fee_payer_default: feePayer }),
      });
      const data = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!response.ok) {
        setError(data?.error?.message ?? 'No se pudo guardar la política');
        return;
      }
      setMessage('Política de comisiones guardada.');
      router.refresh();
    } catch {
      setError('Error de red al guardar');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mx-auto mt-8 max-w-5xl rounded-lg border border-line px-4 py-4" data-testid="fee-policy-card">
      <h2 className="font-serif text-xl tracking-tight">Comisión del PSP en pagos en línea</h2>
      <p className="mt-1 text-xs text-muted">
        Aplica por defecto a los nuevos intentos de pago cuando el residente no elige otra opción.
        El checkout siempre muestra la comisión y quién la paga (FR-062).
      </p>
      {canEdit ? (
        <form onSubmit={save} className="mt-3 flex flex-wrap items-end gap-3">
          <label className="text-xs text-muted">
            Política de la PH
            <select
              value={feePayer}
              onChange={(event) => setFeePayer(event.target.value === 'resident' ? 'resident' : 'community')}
              data-testid="fee-policy-select"
              className="mt-1 block rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-foreground"
            >
              <option value="community">La comunidad absorbe la comisión</option>
              <option value="resident">La comisión se traslada al residente</option>
            </select>
          </label>
          <button
            type="submit"
            disabled={busy}
            data-testid="fee-policy-save"
            className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
          >
            {busy ? 'Guardando…' : 'Guardar política'}
          </button>
          {message ? (
            <span className="text-xs text-mint" data-testid="fee-policy-message">
              {message}
            </span>
          ) : null}
          {error ? (
            <span className="text-xs text-coral" data-testid="fee-policy-error">
              {error}
            </span>
          ) : null}
        </form>
      ) : (
        <p className="mt-2 text-sm text-muted" data-testid="fee-policy-readonly">
          Política actual: {feePayer === 'resident' ? 'la comisión se traslada al residente' : 'la comunidad absorbe la comisión'}.
        </p>
      )}
    </section>
  );
}
