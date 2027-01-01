import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getCommunityMembership } from '@/lib/api/community-access';
import { dateInPanama } from '@/modules/billing/statement';
import { todayInPanama } from '@/modules/billing/late-fees';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import {
  TICKET_PRIORITY_LABELS,
  TICKET_STATUS_LABELS,
  TICKET_STATUSES,
  satisfactionKpi,
  type TicketPriority,
  type TicketStatus,
} from '@/modules/ops/pqrs';
import { TicketActions } from './ticket-actions';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VIEW_ROLES = ['org_admin', 'admin', 'staff', 'board_member'];
const MANAGE_ROLES = ['org_admin', 'admin', 'staff'];

type TicketRow = {
  id: string;
  folio: string;
  category: string;
  description: string;
  status: TicketStatus;
  priority: TicketPriority;
  sla_due_at: string | null;
  created_at: string;
  assigned_to_person_id: string | null;
  survey_score: number | null;
  people: { full_name?: string } | null;
  units: { code?: string } | null;
};

function slaLabel(slaDueAt: string | null, status: TicketStatus, today: string): string {
  if (!slaDueAt) return '—';
  const date = dateInPanama(slaDueAt);
  if (status === 'closed' || status === 'resolved') return date;
  return date < today ? `Vencido (${date})` : date;
}

/** Bandeja PQRS del administrador (US7 / FR-042–FR-043). */
export default async function AdminPqrsPage({
  params,
}: {
  params: Promise<{ community: string }>;
}) {
  const { community } = await params;
  if (!isSupabaseConfigured() || !UUID_RE.test(community)) {
    return (
      <div className="mx-auto max-w-4xl">
        <h1 className="font-serif text-3xl tracking-tight">PQRS</h1>
        <p className="mt-2 text-sm text-muted">Modo demostración: Supabase no está configurado.</p>
      </div>
    );
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) notFound();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/admin/${community}/pqrs`)}`);
  const membership = await getCommunityMembership(supabase, user.id, community);
  if (!membership) notFound();
  if (!VIEW_ROLES.includes(membership.role)) redirect(`/mi-espacio/${community}/pqrs`);
  const canManage = MANAGE_ROLES.includes(membership.role);

  const { data: ticketsData } = await supabase
    .from('tickets')
    .select(
      'id, folio, category, description, status, priority, sla_due_at, created_at, assigned_to_person_id, survey_score, people!person_id(full_name), units(code)',
    )
    .eq('community_id', community)
    .order('created_at', { ascending: false })
    .limit(100);
  const tickets = (ticketsData ?? []) as unknown as TicketRow[];

  const today = todayInPanama();
  const openTickets = tickets.filter((ticket) => ticket.status !== 'closed' && ticket.status !== 'resolved');
  const overdue = openTickets.filter(
    (ticket) => ticket.sla_due_at !== null && dateInPanama(ticket.sla_due_at) < today,
  );
  const kpi = satisfactionKpi(tickets.map((ticket) => ticket.survey_score).filter((s): s is number => s !== null));
  const statusCounts = Object.fromEntries(
    TICKET_STATUSES.map((status) => [status, tickets.filter((ticket) => ticket.status === status).length]),
  ) as Record<TicketStatus, number>;

  return (
    <div className="mx-auto max-w-6xl">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">PQRS · SLA y satisfacción</p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">PQRS</h1>
      <p className="mt-2 text-sm text-muted">
        Quejas, reclamos, solicitudes y sugerencias con SLA por prioridad, historial de cambios y
        encuesta de satisfacción al cierre (24 h después de cerrar).
      </p>

      <dl className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-line bg-surface/60 px-4 py-3">
          <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted">Abiertos / en progreso</dt>
          <dd className="mt-1 text-2xl font-bold tabular-nums" data-testid="pqrs-open-count">
            {statusCounts.open + statusCounts.in_progress}
          </dd>
        </div>
        <div className="rounded-lg border border-line bg-surface/60 px-4 py-3">
          <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted">Vencidos de SLA</dt>
          <dd className="mt-1 text-2xl font-bold tabular-nums" data-testid="pqrs-overdue-count">
            {overdue.length}
          </dd>
        </div>
        <div className="rounded-lg border border-line bg-surface/60 px-4 py-3">
          <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted">Satisfacción (promedio)</dt>
          <dd className="mt-1 text-2xl font-bold tabular-nums" data-testid="pqrs-satisfaction">
            {kpi.responses > 0 ? `${(kpi.averageHundredths / 100).toFixed(2)} / 5` : '—'}
          </dd>
          <dd className="text-xs text-muted">{kpi.responses} respuesta(s)</dd>
        </div>
        <div className="rounded-lg border border-line bg-surface/60 px-4 py-3">
          <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted">Cerrados</dt>
          <dd className="mt-1 text-2xl font-bold tabular-nums" data-testid="pqrs-closed-count">
            {statusCounts.closed}
          </dd>
        </div>
      </dl>

      {tickets.length === 0 ? (
        <p className="mt-6 text-sm text-muted" data-testid="pqrs-empty">
          Aún no hay tickets en esta PH.
        </p>
      ) : (
        <div className="mt-5 overflow-x-auto rounded-lg border border-line" tabIndex={0}>
          <table className="w-full text-left text-sm" data-testid="pqrs-table">
            <thead className="bg-surface/70 text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-3 py-2">Folio</th>
                <th className="px-3 py-2">Unidad</th>
                <th className="px-3 py-2">Categoría</th>
                <th className="px-3 py-2">Descripción</th>
                <th className="px-3 py-2">Prioridad</th>
                <th className="px-3 py-2">Estado</th>
                <th className="px-3 py-2">SLA</th>
                <th className="px-3 py-2">Gestión</th>
              </tr>
            </thead>
            <tbody>
              {tickets.map((ticket) => (
                <tr
                  key={ticket.id}
                  className="border-t border-line/70 align-top"
                  data-testid="ticket-row"
                  data-ticket-id={ticket.id}
                  data-status={ticket.status}
                >
                  <td className="px-3 py-2 font-mono text-xs">{ticket.folio}</td>
                  <td className="px-3 py-2 text-xs">
                    {ticket.units?.code ?? '—'}
                    <br />
                    <span className="text-muted">{ticket.people?.full_name ?? ''}</span>
                  </td>
                  <td className="px-3 py-2 text-xs">{ticket.category}</td>
                  <td className="max-w-[220px] px-3 py-2 text-xs">{ticket.description}</td>
                  <td className="px-3 py-2 text-xs">{TICKET_PRIORITY_LABELS[ticket.priority] ?? ticket.priority}</td>
                  <td className="px-3 py-2 text-xs">
                    <span className="rounded-full border border-line px-2 py-0.5 font-semibold" data-testid="ticket-status-badge">
                      {TICKET_STATUS_LABELS[ticket.status] ?? ticket.status}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-xs">{slaLabel(ticket.sla_due_at, ticket.status, today)}</td>
                  <td className="px-3 py-2">
                    {canManage ? (
                      <TicketActions ticketId={ticket.id} status={ticket.status} />
                    ) : (
                      <span className="text-xs text-muted">Solo lectura</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-6 flex flex-wrap gap-4 text-sm">
        <Link href={`/admin/${community}/dashboard`} className="font-semibold text-primary hover:underline">
          ← Dashboard
        </Link>
        <Link href={`/admin/${community}/agentes`} className="font-semibold text-primary hover:underline">
          Copiloto IA →
        </Link>
      </div>
    </div>
  );
}
