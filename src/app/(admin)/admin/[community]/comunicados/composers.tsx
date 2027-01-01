'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

function useSubmitter(endpoint: string, onDone?: () => void) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(body: Record<string, unknown>): Promise<boolean> {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await response.json().catch(() => null)) as
        | { error?: { message?: string } }
        | null;
      if (!response.ok) {
        setError(data?.error?.message ?? 'No se pudo guardar');
        return false;
      }
      setMessage('Guardado.');
      router.refresh();
      onDone?.();
      return true;
    } catch {
      setError('Error de red al guardar');
      return false;
    } finally {
      setBusy(false);
    }
  }

  return { busy, message, error, submit };
}

/** Redacta y publica un comunicado (normal o urgente) — US9. */
export function AnnouncementComposer({ communityId }: { communityId: string }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [priority, setPriority] = useState<'normal' | 'urgent'>('normal');
  const { busy, message, error, submit } = useSubmitter(
    `/api/communities/${communityId}/announcements`,
    () => {
      setTitle('');
      setBody('');
      setPriority('normal');
    },
  );

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit({ title, body, priority });
      }}
      className="rounded-lg border border-line px-3 py-3"
      data-testid="announcement-form"
    >
      <p className="text-sm font-semibold text-foreground">Nuevo comunicado</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-4">
        <label className="text-xs text-muted sm:col-span-3">
          Título
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            data-testid="announcement-title"
            placeholder="Corte de agua del jueves"
            className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-foreground"
          />
        </label>
        <label className="text-xs text-muted">
          Prioridad
          <select
            value={priority}
            onChange={(event) => setPriority(event.target.value === 'urgent' ? 'urgent' : 'normal')}
            data-testid="announcement-priority"
            className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-foreground"
          >
            <option value="normal">Normal</option>
            <option value="urgent">Urgente (push + WhatsApp)</option>
          </select>
        </label>
      </div>
      <label className="mt-2 block text-xs text-muted">
        Contenido
        <textarea
          value={body}
          onChange={(event) => setBody(event.target.value)}
          rows={3}
          data-testid="announcement-body"
          placeholder="Detalle del comunicado para los residentes…"
          className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-foreground"
        />
      </label>
      <div className="mt-2 flex items-center gap-3">
        <button
          type="submit"
          disabled={busy}
          data-testid="announcement-submit"
          className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
        >
          {busy ? 'Publicando…' : 'Publicar comunicado'}
        </button>
        {message ? (
          <span className="text-xs text-mint" data-testid="announcement-message">
            {message}
          </span>
        ) : null}
        {error ? (
          <span className="text-xs text-coral" data-testid="announcement-error">
            {error}
          </span>
        ) : null}
      </div>
    </form>
  );
}

/** Publica un evento con confirmación de asistencia — US9. */
export function EventComposer({ communityId }: { communityId: string }) {
  const [title, setTitle] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const { busy, message, error, submit } = useSubmitter(`/api/communities/${communityId}/events`, () => {
    setTitle('');
    setStartsAt('');
    setLocation('');
    setDescription('');
  });

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit({ title, starts_at: startsAt, location, description });
      }}
      className="rounded-lg border border-line px-3 py-3"
      data-testid="event-form"
    >
      <p className="text-sm font-semibold text-foreground">Nuevo evento</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-xs text-muted">
          Título
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            data-testid="event-title"
            placeholder="Asamblea extraordinaria"
            className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-foreground"
          />
        </label>
        <label className="text-xs text-muted">
          Fecha y hora (Panamá)
          <input
            type="datetime-local"
            value={startsAt}
            onChange={(event) => setStartsAt(event.target.value)}
            data-testid="event-starts-at"
            className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-foreground"
          />
        </label>
        <label className="text-xs text-muted">
          Lugar
          <input
            value={location}
            onChange={(event) => setLocation(event.target.value)}
            data-testid="event-location"
            placeholder="Salón de eventos"
            className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-foreground"
          />
        </label>
        <label className="text-xs text-muted">
          Descripción
          <input
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            data-testid="event-description"
            placeholder="Orden del día…"
            className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-foreground"
          />
        </label>
      </div>
      <div className="mt-2 flex items-center gap-3">
        <button
          type="submit"
          disabled={busy}
          data-testid="event-submit"
          className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
        >
          {busy ? 'Publicando…' : 'Publicar evento'}
        </button>
        {message ? (
          <span className="text-xs text-mint" data-testid="event-message">
            {message}
          </span>
        ) : null}
        {error ? (
          <span className="text-xs text-coral" data-testid="event-error">
            {error}
          </span>
        ) : null}
      </div>
    </form>
  );
}
