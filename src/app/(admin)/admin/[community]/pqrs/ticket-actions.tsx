'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  TICKET_STATUSES,
  TICKET_STATUS_LABELS,
  isValidTicketTransition,
  type TicketStatus,
} from '@/modules/ops/pqrs';

/** Gestión de estado de un ticket (admin/staff) — US7. */
export function TicketActions({
  ticketId,
  status,
}: {
  ticketId: string;
  status: TicketStatus;
}) {
  const router = useRouter();
  const allowed = TICKET_STATUSES.filter((candidate) => candidate !== status && isValidTicketTransition(status, candidate));
  const [next, setNext] = useState<TicketStatus>(allowed[0] ?? TICKET_STATUSES[0]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/tickets/${ticketId}/status`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: next, note: note.trim() || null }),
      });
      const data = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!response.ok) {
        setError(data?.error?.message ?? 'No se pudo actualizar el ticket');
        return;
      }
      setNote('');
      router.refresh();
    } catch {
      setError('Error de red al actualizar el ticket');
    } finally {
      setBusy(false);
    }
  }

  if (allowed.length === 0) {
    return <span className="text-xs text-muted">Sin acciones</span>;
  }

  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-1.5">
      <select
        value={next}
        onChange={(event) => setNext(event.target.value as TicketStatus)}
        data-testid="ticket-status-select"
        aria-label="Nuevo estado"
        className="rounded-md border border-line bg-surface px-1.5 py-1 text-xs text-foreground"
      >
        {allowed.map((option) => (
          <option key={option} value={option}>
            {TICKET_STATUS_LABELS[option]}
          </option>
        ))}
      </select>
      <input
        value={note}
        onChange={(event) => setNote(event.target.value)}
        placeholder="Nota (opcional)"
        data-testid="ticket-note-input"
        className="w-36 rounded-md border border-line bg-surface px-1.5 py-1 text-xs text-foreground"
      />
      <button
        type="submit"
        disabled={busy}
        data-testid="ticket-status-submit"
        className="rounded-md bg-primary px-2 py-1 text-xs font-semibold text-primary-foreground disabled:opacity-50"
      >
        {busy ? '…' : 'Cambiar'}
      </button>
      {error ? (
        <span className="text-xs text-coral" data-testid="ticket-action-error">
          {error}
        </span>
      ) : null}
    </form>
  );
}
