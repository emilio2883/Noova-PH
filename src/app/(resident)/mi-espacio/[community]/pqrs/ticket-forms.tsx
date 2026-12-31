'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { TICKET_CATEGORIES } from '@/modules/ops/pqrs';

/** Formulario de nuevo ticket PQRS (US7 / FR-042). */
export function NewTicketForm({ communityId }: { communityId: string }) {
  const router = useRouter();
  const [category, setCategory] = useState<string>('plomería');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const response = await fetch(`/api/communities/${communityId}/tickets`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ category, description: description.trim() }),
      });
      const data = (await response.json().catch(() => null)) as
        | { ticket?: { folio?: string; priority?: string }; error?: { message?: string } }
        | null;
      if (!response.ok) {
        setError(data?.error?.message ?? 'No se pudo crear el ticket');
        return;
      }
      setMessage(`Ticket ${data?.ticket?.folio ?? ''} creado (prioridad ${data?.ticket?.priority ?? 'normal'}).`);
      setDescription('');
      router.refresh();
    } catch {
      setError('Error de red al crear el ticket');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="rounded-lg border border-line px-3 py-3" data-testid="new-ticket-form">
      <p className="text-sm font-semibold text-foreground">Reportar una incidencia</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        <label className="text-xs text-muted">
          Categoría
          <select
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            data-testid="ticket-category"
            className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-foreground"
          >
            {TICKET_CATEGORIES.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-muted sm:col-span-2">
          Descripción
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            rows={2}
            data-testid="ticket-description"
            placeholder="Cuéntanos qué pasa (ej.: fuga de agua en el baño)…"
            className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-foreground"
          />
        </label>
      </div>
      <div className="mt-2 flex items-center gap-3">
        <button
          type="submit"
          disabled={busy}
          data-testid="ticket-submit"
          className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
        >
          {busy ? 'Enviando…' : 'Crear ticket'}
        </button>
        {message ? (
          <span className="text-xs text-mint" data-testid="ticket-message">
            {message}
          </span>
        ) : null}
        {error ? (
          <span className="text-xs text-coral" data-testid="ticket-error">
            {error}
          </span>
        ) : null}
      </div>
    </form>
  );
}

/** Encuesta de satisfacción (1–5) de un ticket cerrado (US7 / FR-043). */
export function SurveyForm({ ticketId }: { ticketId: string }) {
  const router = useRouter();
  const [score, setScore] = useState('5');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/tickets/${ticketId}/survey`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ score: Number(score), comment: comment.trim() || null }),
      });
      const data = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!response.ok) {
        setError(data?.error?.message ?? 'No se pudo enviar la encuesta');
        return;
      }
      router.refresh();
    } catch {
      setError('Error de red al enviar la encuesta');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-2 flex flex-wrap items-end gap-2 rounded-md border border-primary/40 bg-primary/5 px-2 py-2" data-testid="survey-form">
      <label className="text-xs text-muted">
        ¿Qué tan satisfecho quedaste? (1–5)
        <select
          value={score}
          onChange={(event) => setScore(event.target.value)}
          data-testid="survey-score"
          className="mt-1 block rounded-md border border-line bg-surface px-2 py-1 text-sm text-foreground"
        >
          {['5', '4', '3', '2', '1'].map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
      </label>
      <label className="min-w-[160px] flex-1 text-xs text-muted">
        Comentario (opcional)
        <input
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          data-testid="survey-comment"
          className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1 text-sm text-foreground"
        />
      </label>
      <button
        type="submit"
        disabled={busy}
        data-testid="survey-submit"
        className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
      >
        {busy ? 'Enviando…' : 'Enviar encuesta'}
      </button>
      {error ? (
        <span className="text-xs text-coral" data-testid="survey-error">
          {error}
        </span>
      ) : null}
    </form>
  );
}
