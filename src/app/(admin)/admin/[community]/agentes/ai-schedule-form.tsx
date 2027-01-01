'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/** FR-049: horario de atención de los agentes por PH (hora de Panamá). */
export function AiScheduleForm({
  communityId,
  enabled,
  startHour,
  endHour,
}: {
  communityId: string;
  enabled: boolean;
  startHour: number;
  endHour: number;
}) {
  const router = useRouter();
  const [hoursEnabled, setHoursEnabled] = useState(enabled);
  const [start, setStart] = useState(String(startHour));
  const [end, setEnd] = useState(String(endHour));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const response = await fetch('/api/agent-settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          community_id: communityId,
          agent_hours_enabled: hoursEnabled,
          agent_hours_start: Number(start),
          agent_hours_end: Number(end),
        }),
      });
      const data = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!response.ok) {
        setError(data?.error?.message ?? 'No se pudo guardar el horario');
        return;
      }
      setMessage('Horario guardado.');
      router.refresh();
    } catch {
      setError('Error de red al guardar');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="mt-3 rounded-md border border-line px-3 py-3" data-testid="ai-schedule-form">
      <p className="text-xs font-semibold text-foreground">Horario de atención del asistente (hora de Panamá)</p>
      <label className="mt-2 flex items-center gap-2 text-xs text-foreground">
        <input
          type="checkbox"
          checked={hoursEnabled}
          onChange={(event) => setHoursEnabled(event.target.checked)}
          data-testid="ai-schedule-enabled"
        />
        Restringir a un horario (fuera de él responde con derivación a humano y no consume IA)
      </label>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="text-xs text-muted">
          Desde (hora)
          <input
            type="number"
            min={0}
            max={23}
            value={start}
            onChange={(event) => setStart(event.target.value)}
            data-testid="ai-schedule-start"
            className="mt-1 block w-20 rounded-md border border-line bg-surface px-2 py-1 text-sm text-foreground"
          />
        </label>
        <label className="text-xs text-muted">
          Hasta (hora)
          <input
            type="number"
            min={1}
            max={24}
            value={end}
            onChange={(event) => setEnd(event.target.value)}
            data-testid="ai-schedule-end"
            className="mt-1 block w-20 rounded-md border border-line bg-surface px-2 py-1 text-sm text-foreground"
          />
        </label>
        <button
          type="submit"
          disabled={busy}
          data-testid="ai-schedule-save"
          className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
        >
          {busy ? 'Guardando…' : 'Guardar horario'}
        </button>
      </div>
      {message ? (
        <p className="mt-1 text-xs text-mint" data-testid="ai-schedule-message">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="mt-1 text-xs text-coral" data-testid="ai-schedule-error">
          {error}
        </p>
      ) : null}
    </form>
  );
}
