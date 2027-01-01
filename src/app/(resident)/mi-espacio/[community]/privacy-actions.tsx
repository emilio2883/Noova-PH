'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/** Ley 81/2019: el residente descarga sus datos o solicita su supresión. */
export function PrivacyActions() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function requestErasure() {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const response = await fetch('/api/me/data-erasure', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = (await response.json().catch(() => null)) as
        | { request?: { status?: string; already_requested?: boolean }; error?: { message?: string } }
        | null;
      if (!response.ok) {
        setError(data?.error?.message ?? 'No se pudo registrar la solicitud');
        return;
      }
      setMessage(
        data?.request?.already_requested
          ? 'Ya tienes una solicitud de supresión pendiente de revisión.'
          : 'Solicitud registrada. Administración la revisará y te contactará.',
      );
      router.refresh();
    } catch {
      setError('Error de red al registrar la solicitud');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <a
          href="/api/me/data-export"
          data-testid="data-export-link"
          className="font-semibold text-primary hover:underline"
        >
          Descargar mis datos (JSON) →
        </a>
        <button
          type="button"
          disabled={busy}
          onClick={() => void requestErasure()}
          data-testid="data-erasure-button"
          className="rounded-md border border-line px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-primary/10 disabled:opacity-50"
        >
          {busy ? 'Enviando…' : 'Solicitar supresión de mis datos'}
        </button>
      </div>
      {message ? (
        <p className="text-xs text-mint" data-testid="data-erasure-message">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="text-xs text-coral" data-testid="data-erasure-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
