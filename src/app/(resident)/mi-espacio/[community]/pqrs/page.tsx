import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getCommunityMembership } from '@/lib/api/community-access';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { dateInPanama } from '@/modules/billing/statement';
import {
  TICKET_PRIORITY_LABELS,
  TICKET_STATUS_LABELS,
  type TicketPriority,
  type TicketStatus,
} from '@/modules/ops/pqrs';
import { NewTicketForm, SurveyForm } from './ticket-forms';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type TicketRow = {
  id: string;
  folio: string;
  category: string;
  description: string;
  status: TicketStatus;
  priority: TicketPriority;
  sla_due_at: string | null;
  created_at: string;
  survey_sent_at: string | null;
  survey_score: number | null;
};

type EventRow = {
  ticket_id: string;
  kind: string;
  from_status: string | null;
  to_status: string | null;
  note: string | null;
  created_at: string;
};

/** PQRS del residente: crear ticket, seguir su historial y responder la encuesta (US7). */
export default async function ResidentPqrsPage({
  params,
}: {
  params: Promise<{ community: string }>;
}) {
  const { community } = await params;
  if (!isSupabaseConfigured() || !UUID_RE.test(community)) {
    return (
      <main className="mx-auto max-w-2xl px-5 py-10">
        <h1 className="font-serif text-3xl tracking-tight">PQRS</h1>
        <p className="mt-2 text-sm text-muted">Modo demostración: Supabase no está configurado.</p>
      </main>
    );
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) notFound();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/mi-espacio/${community}/pqrs`)}`);
  const membership = await getCommunityMembership(supabase, user.id, community);
  if (!membership) notFound();
  const { data: communityData } = await supabase
    .from('communities')
    .select('name')
    .eq('id', community)
    .maybeSingle();
  if (!communityData) notFound();

  const [ticketsResult, eventsResult] = await Promise.all([
    supabase
      .from('tickets')
      .select('id, folio, category, description, status, priority, sla_due_at, created_at, survey_sent_at, survey_score')
      .eq('community_id', community)
      .order('created_at', { ascending: false })
      .limit(50),
    supabase
      .from('ticket_events')
      .select('ticket_id, kind, from_status, to_status, note, created_at')
      .eq('community_id', community)
      .order('created_at', { ascending: true })
      .limit(300),
  ]);
  const tickets = (ticketsResult.data ?? []) as unknown as TicketRow[];
  const events = (eventsResult.data ?? []) as unknown as EventRow[];

  return (
    <main className="mx-auto max-w-2xl px-5 py-10">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
        {(communityData as { name?: string }).name ?? 'Mi espacio'} · PQRS
      </p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">PQRS</h1>
      <p className="mt-2 text-sm text-muted">
        Reporta quejas, reclamos, solicitudes o sugerencias. Recibirás un número de seguimiento, un
        SLA según la prioridad y podrás ver cada cambio de estado.
      </p>

      <div className="mt-4">
        <NewTicketForm communityId={community} />
      </div>

      <section className="mt-6">
        <h2 className="font-serif text-xl tracking-tight">Mis tickets</h2>
        {tickets.length === 0 ? (
          <p className="mt-2 text-sm text-muted" data-testid="resident-pqrs-empty">
            Aún no has creado tickets.
          </p>
        ) : (
          <div className="mt-3 space-y-3">
            {tickets.map((ticket) => {
              const history = events.filter((event) => event.ticket_id === ticket.id);
              const needsSurvey =
                ticket.status === 'closed' && ticket.survey_sent_at !== null && ticket.survey_score === null;
              return (
                <div
                  key={ticket.id}
                  className="rounded-lg border border-line bg-surface/50 px-3 py-3"
                  data-testid="resident-ticket-row"
                  data-ticket-id={ticket.id}
                  data-status={ticket.status}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-mono text-xs text-primary" data-testid="resident-ticket-folio">
                      {ticket.folio}
                    </p>
                    <span className="text-sm font-semibold text-foreground" data-testid="resident-ticket-status">
                      {TICKET_STATUS_LABELS[ticket.status] ?? ticket.status}
                    </span>
                    <span className="rounded-full border border-line px-2 py-0.5 text-[10px] text-muted">
                      {ticket.category} · {TICKET_PRIORITY_LABELS[ticket.priority] ?? ticket.priority}
                    </span>
                    {ticket.sla_due_at ? (
                      <span className="ml-auto font-mono text-[10px] text-muted">
                        SLA {dateInPanama(ticket.sla_due_at)}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-sm text-muted">{ticket.description}</p>
                  {history.length > 0 ? (
                    <ul className="mt-2 space-y-0.5 text-[11px] text-muted" data-testid="resident-ticket-history">
                      {history.map((event, index) => (
                        <li key={`${ticket.id}-${index}`}>
                          {dateInPanama(event.created_at)} ·{' '}
                          {event.kind === 'status_changed'
                            ? `${TICKET_STATUS_LABELS[event.from_status as TicketStatus] ?? event.from_status ?? ''} → ${TICKET_STATUS_LABELS[event.to_status as TicketStatus] ?? event.to_status ?? ''}${event.note ? ` · ${event.note}` : ''}`
                            : event.kind === 'created'
                              ? 'Ticket creado'
                              : event.kind === 'survey_sent'
                                ? 'Encuesta enviada'
                                : event.kind === 'survey_responded'
                                  ? `Encuesta respondida · ${event.note ?? ''}`
                                  : event.kind}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {needsSurvey ? <SurveyForm ticketId={ticket.id} /> : null}
                  {ticket.survey_score !== null ? (
                    <p className="mt-2 text-xs text-mint" data-testid="resident-ticket-survey">
                      Tu evaluación: {ticket.survey_score}/5 · ¡gracias por responder!
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <Link
        href={`/mi-espacio/${community}`}
        className="mt-6 inline-block text-sm font-semibold text-primary hover:underline"
      >
        ← Volver a mi espacio
      </Link>
    </main>
  );
}
