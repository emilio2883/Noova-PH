import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getCommunityMembership } from '@/lib/api/community-access';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { PushToggle } from './push-toggle';
import {
  MarkReadButton,
  RsvpButtons,
} from './read-rsvp';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type AnnouncementRow = {
  id: string;
  title: string;
  body: string;
  priority: string;
  published_at: string | null;
};

type EventRow = {
  id: string;
  title: string;
  description: string;
  location: string | null;
  starts_at: string;
};

const DATE_FMT = new Intl.DateTimeFormat('es-PA', {
  timeZone: 'America/Panama',
  weekday: 'short',
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

function formatEventDate(iso: string): string {
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? iso.slice(0, 16) : DATE_FMT.format(new Date(parsed));
}

/** Comunicados y eventos para el residente: acuse de lectura y RSVP (US9 / FR-041). */
export default async function ResidentAnnouncementsPage({
  params,
}: {
  params: Promise<{ community: string }>;
}) {
  const { community } = await params;
  if (!isSupabaseConfigured() || !UUID_RE.test(community)) {
    return (
      <main className="mx-auto max-w-2xl px-5 py-10">
        <h1 className="font-serif text-3xl tracking-tight">Comunicados</h1>
        <p className="mt-2 text-sm text-muted">Modo demostración: Supabase no está configurado.</p>
      </main>
    );
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) notFound();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/mi-espacio/${community}/comunicados`)}`);
  const membership = await getCommunityMembership(supabase, user.id, community);
  if (!membership) notFound();
  const { data: communityData } = await supabase
    .from('communities')
    .select('name')
    .eq('id', community)
    .maybeSingle();
  if (!communityData) notFound();

  const [announcementsResult, readsResult, eventsResult, rsvpsResult] = await Promise.all([
    supabase
      .from('announcements')
      .select('id, title, body, priority, published_at')
      .eq('community_id', community)
      .eq('status', 'published')
      .order('published_at', { ascending: false })
      .limit(30),
    supabase.from('announcement_reads').select('announcement_id').eq('community_id', community),
    supabase
      .from('events')
      .select('id, title, description, location, starts_at')
      .eq('community_id', community)
      .eq('status', 'published')
      .order('starts_at', { ascending: true })
      .limit(20),
    supabase.from('event_rsvps').select('event_id, response').eq('community_id', community),
  ]);
  const announcements = (announcementsResult.data ?? []) as unknown as AnnouncementRow[];
  const readIds = new Set(
    ((readsResult.data ?? []) as Array<{ announcement_id: string }>).map((row) => row.announcement_id),
  );
  const events = (eventsResult.data ?? []) as unknown as EventRow[];
  const rsvpByEvent = new Map(
    ((rsvpsResult.data ?? []) as Array<{ event_id: string; response: string }>).map((row) => [
      row.event_id,
      row.response,
    ]),
  );

  return (
    <main className="mx-auto max-w-2xl px-5 py-10">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
        {(communityData as { name?: string }).name ?? 'Mi espacio'} · Comunicados
      </p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">Comunicados y eventos</h1>
      <p className="mt-2 text-sm text-muted">
        Confirma la lectura de cada comunicado y responde si asistirás a los eventos de la comunidad.
      </p>
      <PushToggle communityId={community} />

      <section className="mt-5">
        <h2 className="font-serif text-xl tracking-tight">Comunicados</h2>
        {announcements.length === 0 ? (
          <p className="mt-2 text-sm text-muted" data-testid="resident-announcements-empty">
            Aún no hay comunicados publicados.
          </p>
        ) : (
          <div className="mt-3 space-y-2">
            {announcements.map((announcement) => {
              const read = readIds.has(announcement.id);
              return (
                <article
                  key={announcement.id}
                  className="rounded-lg border border-line bg-surface/50 px-3 py-3"
                  data-testid="announcement-card"
                  data-announcement-id={announcement.id}
                  data-priority={announcement.priority}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    {announcement.priority === 'urgent' ? (
                      <span className="rounded-full border border-coral/50 bg-coral/10 px-2 py-0.5 text-[10px] font-semibold text-coral">
                        URGENTE
                      </span>
                    ) : null}
                    <h3 className="text-sm font-semibold text-foreground">{announcement.title}</h3>
                    {announcement.published_at ? (
                      <span className="ml-auto font-mono text-[10px] text-muted">
                        {announcement.published_at.slice(0, 10)}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-muted">{announcement.body}</p>
                  <div className="mt-2">
                    {read ? (
                      <span className="text-xs font-semibold text-mint" data-testid="read-badge">
                        Leído ✓
                      </span>
                    ) : (
                      <MarkReadButton announcementId={announcement.id} />
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="mt-7">
        <h2 className="font-serif text-xl tracking-tight">Eventos</h2>
        {events.length === 0 ? (
          <p className="mt-2 text-sm text-muted" data-testid="resident-events-empty">
            Aún no hay eventos publicados.
          </p>
        ) : (
          <div className="mt-3 space-y-2">
            {events.map((event) => {
              const myRsvp = rsvpByEvent.get(event.id) ?? null;
              return (
                <article
                  key={event.id}
                  className="rounded-lg border border-line bg-surface/50 px-3 py-3"
                  data-testid="event-card"
                  data-event-id={event.id}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-foreground">{event.title}</h3>
                    <span className="ml-auto font-mono text-[10px] text-muted">{formatEventDate(event.starts_at)}</span>
                  </div>
                  {event.location ? <p className="mt-0.5 text-xs text-primary">{event.location}</p> : null}
                  {event.description ? <p className="mt-1 text-sm text-muted">{event.description}</p> : null}
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <RsvpButtons eventId={event.id} current={myRsvp} />
                    {myRsvp ? (
                      <span className="text-xs font-semibold text-mint" data-testid="rsvp-badge">
                        {myRsvp === 'going' ? 'Asistiré ✓' : 'No podré'}
                      </span>
                    ) : null}
                  </div>
                </article>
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
