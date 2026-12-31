'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

export interface AgentActionRaw {
  id: string;
  tool_name: string;
  risk: string;
  summary: string;
  status: string;
  args: Record<string, unknown> | null;
  error: string | null;
  expires_at: string;
  created_at: string;
  result: Record<string, unknown> | null;
}

/**
 * Cola de aprobaciones del copiloto (US6 / T054): el humano aprueba o rechaza
 * lo que el agente propone (dinero/comunicados). La aprobación es de un solo uso.
 */
export function ApprovalsPanel({ actions }: { actions: AgentActionRaw[] }) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function decide(id: string, decision: 'approve' | 'reject') {
    setBusyId(id);
    setError(null);
    try {
      const response = await fetch(`/api/agent-actions/${id}/${decision}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: decision === 'reject' ? JSON.stringify({ reason: 'Rechazado desde el panel' }) : '{}',
      });
      const data = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!response.ok) {
        setError(data?.error?.message ?? 'No se pudo completar la decisión.');
        return;
      }
      router.refresh();
    } catch {
      setError('Error de red al decidir la acción.');
    } finally {
      setBusyId(null);
    }
  }

  if (actions.length === 0) {
    return (
      <p className="mt-2 text-sm text-muted" data-testid="approvals-empty">
        Sin acciones propuestas todavía. Cuando el copiloto proponga un gasto o un comunicado,
        aparecerá aquí para tu aprobación.
      </p>
    );
  }

  return (
    <div className="mt-3 space-y-2" data-testid="approvals-list">
      {error ? (
        <p className="text-xs text-coral" data-testid="approvals-error" role="alert">
          {error}
        </p>
      ) : null}
      {actions.map((action) => (
        <div
          key={action.id}
          className="rounded-lg border border-line px-3 py-2"
          data-testid="agent-action-row"
          data-action-id={action.id}
          data-status={action.status}
          data-tool={action.tool_name}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-foreground">{action.summary}</p>
              <p className="mt-0.5 font-mono text-[11px] text-muted">
                {action.tool_name} · riesgo {action.risk} · estado {action.status}
              </p>
            </div>
            {action.status === 'pending_approval' ? (
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busyId === action.id}
                  onClick={() => void decide(action.id, 'approve')}
                  data-testid="approve-action-button"
                  className="rounded-md bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground disabled:opacity-50"
                >
                  Aprobar
                </button>
                <button
                  type="button"
                  disabled={busyId === action.id}
                  onClick={() => void decide(action.id, 'reject')}
                  data-testid="reject-action-button"
                  className="rounded-md border border-line px-3 py-1 text-xs font-semibold text-foreground disabled:opacity-50"
                >
                  Rechazar
                </button>
              </div>
            ) : (
              <span className="font-mono text-[11px] text-muted" data-testid="agent-action-status">
                {action.status}
              </span>
            )}
          </div>
          {action.error ? <p className="mt-1 text-xs text-warn">{action.error}</p> : null}
        </div>
      ))}
    </div>
  );
}
