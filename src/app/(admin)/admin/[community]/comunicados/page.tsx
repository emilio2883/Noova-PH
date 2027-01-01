import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getCommunityMembership } from '@/lib/api/community-access';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { dateInPanama } from '@/modules/billing/statement';
import { computeReadStats, formatPctBps, rsvpSummary } from '@/modules/ops/announcements';
import { AnnouncementComposer, EventComposer } from './composers';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VIEW_ROLES = ['org_admin', 'admin', 'staff', 'board_member'];
const WRITE_ROLES = ['org_admin', 'admin', 'staff'];

type AnnouncementRow = {
  id: string;
  title: string;
  body: string;
  status: string;
  priority: string;
  published_at: string | null;
  created_at: string;
};

type EventRow = {
  id: string;
  title: string;
  description: string;
  location: string | null;
  starts_at: string;
};

type RsvpRow = {
  event_id: string;
  response: string;
  people: { full_name?: string } | null;
  units: { code?: string } | null;
};

/** Comunicados con acuse de lectura por torre y eventos con RSVP (US9 / FR-041). */
export default async function AdminAnnouncementsPage({
  params,
}: {
  params: Promise<{ community: string }>;
}) {
  const { community } = await params;
  if (!isSupabaseConfigured() || !UUID_RE.test(community)) {
    return (
      <div className="mx-auto max-w-4xl">
        <h1 className="font-serif text-3xl tracking-tight">Comunicados</h1>
        <p className="mt-2 text-sm text-muted">Modo demostración: Supabase no está configurado.</p>
      </div>
    );
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) notFound();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/admin/${community}/comunicados`)}`);
  const membership = await getCommunityMembership(supabase, user.id, community);
  if (!membership) notFound();
  if (!VIEW_ROLES.includes(membership.role)) redirect(`/mi-espacio/${community}/comunicados`);
  const canWrite = WRITE_ROLES.includes(membership.role);

  const [announcementsResult, readsResult, unitsResult, relationsResult, eventsResult, rsvpsResult] =
    await Promise.all([
      supabase
        .from('announcements')
        .select('id, title, body, status, priority, published_at, created_at')
        .eq('community_id', community)
        .order('created_at', { ascending: false })
        .limit(30),
      supabase.from('announcement_reads').select('announcement_id, person_id').eq('community_id', community),
      supabase.from('units').select('id, status, tower:towers(name)').eq('community_id', community),
      supabase.from('unit_relations').select('unit_id, person_id').eq('community_id', community),
      supabase
        .from('events')
        .select('id, title, description, location, starts_at')
        .eq('community_id', community)
        .order('starts_at', { ascending: true })
        .limit(30),
      supabase
        .from('event_rsvps')
        .select('event_id, response, people(full_name), units(code)')
        .eq('community_id', community),
    ]);

  const announcements = (announcementsResult.data ?? []) as unknown as AnnouncementRow[];
  const reads = (readsResult.data ?? []) as Array<{ announcement_id: string; person_id: string }>;
  const units = ((unitsResult.data ?? []) as unknown as Array<{
    id: string;
    status: string;
    tower: { name?: string } | null;
  }>)
    .filter((unit) => unit.status === 'active')
    .map((unit) => ({ id: unit.id, towerName: unit.tower?.name ?? null }));
  const relations = ((relationsResult.data ?? []) as Array<{ unit_id: string; person_id: string }>).map(
    (row) => ({ unitId: row.unit_id, personId: row.person_id }),
  );
  const events = (eventsResult.data ?? []) as unknown as EventRow[];
  const rsvps = (rsvpsResult.data ?? []) as unknown as RsvpRow[];

  return (
    <div className="mx-auto max-w-5xl">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
        Comunicados y eventos
      </p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">Comunicados y eventos</h1>
      <p className="mt-2 text-sm text-muted">
        Publica comunicados con acuse de lectura por torre y eventos con confirmación de asistencia.
        Los urgentes se envían por push y WhatsApp a quienes tengan el canal activo, registrando la
        entrega.
      </p>

      {canWrite ? (
        <div className="mt-5 space-y-3">
          <AnnouncementComposer communityId={community} />
          <EventComposer communityId={community} />
        </div>
      ) : null}

      <section className="mt-8">
        <h2 className="font-serif text-xl tracking-tight">Comunicados</h2>
        {announcements.length === 0 ? (
          <p className="mt-2 text-sm text-muted" data-testid="announcements-empty">
            Aún no hay comunicados.
          </p>
        ) : (
          <div className="mt-3 space-y-2">
            {announcements.map((announcement) => {
              const readers = reads
                .filter((read) => read.announcement_id === announcement.id)
                .map((read) => read.person_id);
              const stats = computeReadStats(units, relations, readers);
              return (
                <div
                  key={announcement.id}
                  className="rounded-lg border border-line px-3 py-2"
                  data-testid="announcement-row"
                  data-announcement-id={announcement.id}
                  data-priority={announcement.priority}
                  data-status={announcement.status}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-foreground">{announcement.title}</p>
                    {announcement.priority === 'urgent' ? (
                      <span className="rounded-full border border-coral/50 bg-coral/10 px-2 py-0.5 text-[10px] font-semibold text-coral">
                        URGENTE
                      </span>
                    ) : null}
                    {announcement.status === 'draft' ? (
                      <span className="rounded-full border border-line px-2 py-0.5 text-[10px] text-muted">Borrador</span>
                    ) : null}
                    <span className="ml-auto font-mono text-[11px] text-muted" data-testid="announcement-read-pct">
                      Leído {stats.readUnits}/{stats.totalUnits} unidades ({formatPctBps(stats.readPctBps)})
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-muted">{announcement.body}</p>
                  {stats.byTower.length > 0 ? (
                    <p className="mt-1 text-[11px] text-muted" data-testid="announcement-read-by-tower">
                      {stats.byTower.map((tower) => `${tower.tower}: ${formatPctBps(tower.pctBps)}`).join(' · ')}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="mt-8">
        <h2 className="font-serif text-xl tracking-tight">Eventos</h2>
        {events.length === 0 ? (
          <p className="mt-2 text-sm text-muted" data-testid="events-empty">
            Aún no hay eventos.
          </p>
        ) : (
          <div className="mt-3 space-y-2">
            {events.map((event) => {
              const list = rsvps.filter((rsvp) => rsvp.event_id === event.id);
              const summary = rsvpSummary(list);
              const going = list.filter((rsvp) => rsvp.response === 'going');
              return (
                <div
                  key={event.id}
                  className="rounded-lg border border-line px-3 py-2"
                  data-testid="event-row"
                  data-event-id={event.id}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-foreground">{event.title}</p>
                    <span className="font-mono text-[11px] text-muted">
                      {dateInPanama(event.starts_at)}
                      {event.location ? ` · ${event.location}` : ''}
                    </span>
                    <span className="ml-auto font-mono text-[11px]" data-testid="event-rsvp-counts">
                      Asistiré: {summary.going} · No podrá: {summary.notGoing}
                    </span>
                  </div>
                  {event.description ? <p className="mt-1 text-xs text-muted">{event.description}</p> : null}
                  <div className="mt-1 flex flex-wrap items-center gap-3 text-xs">
                    {going.length > 0 ? (
                      <span className="text-muted" data-testid="event-going-list">
                        {going
                          .map((rsvp) => `${rsvp.people?.full_name ?? '—'}${rsvp.units?.code ? ` (${rsvp.units.code})` : ''}`)
                          .join(', ')}
                      </span>
                    ) : null}
                    <a
                      href={`/api/events/${event.id}/rsvp-export`}
                      data-testid="event-export-link"
                      className="font-semibold text-primary hover:underline"
                    >
                      Exportar asistentes CSV →
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <div className="mt-6 flex flex-wrap gap-4 text-sm">
        <Link href={`/admin/${community}/dashboard`} className="font-semibold text-primary hover:underline">
          ← Dashboard
        </Link>
      </div>
    </div>
  );
}
