'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/** Acuse de lectura de un comunicado (US9, escenario 1). */
export function MarkReadButton({ announcementId }: { announcementId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            const response = await fetch(`/api/announcements/${announcementId}/read`, { method: 'POST' });
            if (!response.ok) {
              const data = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
              setError(data?.error?.message ?? 'No se pudo marcar como leído');
              return;
            }
            router.refresh();
          } catch {
            setError('Error de red');
          } finally {
            setBusy(false);
          }
        }}
        data-testid="mark-read-button"
        className="rounded-md bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground disabled:opacity-50"
      >
        {busy ? '…' : 'Confirmar lectura'}
      </button>
      {error ? (
        <span className="text-xs text-coral" data-testid="mark-read-error">
          {error}
        </span>
      ) : null}
    </span>
  );
}

/** Confirmación de asistencia a un evento (US9, escenario 2). */
export function RsvpButtons({
  eventId,
  current,
}: {
  eventId: string;
  current: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function send(response: 'going' | 'not_going') {
    setBusy(response);
    setError(null);
    try {
      const result = await fetch(`/api/events/${eventId}/rsvp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ response }),
      });
      if (!result.ok) {
        const data = (await result.json().catch(() => null)) as { error?: { message?: string } } | null;
        setError(data?.error?.message ?? 'No se pudo registrar tu respuesta');
        return;
      }
      router.refresh();
    } catch {
      setError('Error de red');
    } finally {
      setBusy(null);
    }
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={busy !== null}
        onClick={() => void send('going')}
        data-testid="rsvp-going-button"
        className={
          current === 'going'
            ? 'rounded-md bg-mint px-2.5 py-1 text-xs font-semibold text-[#071C2C]'
            : 'rounded-md border border-line px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-primary/10'
        }
      >
        {busy === 'going' ? '…' : 'Asistiré'}
      </button>
      <button
        type="button"
        disabled={busy !== null}
        onClick={() => void send('not_going')}
        data-testid="rsvp-not-going-button"
        className={
          current === 'not_going'
            ? 'rounded-md bg-surface px-2.5 py-1 text-xs font-semibold text-foreground ring-1 ring-line'
            : 'rounded-md border border-line px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-primary/10'
        }
      >
        {busy === 'not_going' ? '…' : 'No podré'}
      </button>
      {error ? (
        <span className="text-xs text-coral" data-testid="rsvp-error">
          {error}
        </span>
      ) : null}
    </span>
  );
}
