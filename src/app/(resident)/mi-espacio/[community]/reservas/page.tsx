import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getCommunityMembership } from '@/lib/api/community-access';
import { formatCents, type Currency } from '@/lib/money';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { todayInPanama } from '@/modules/billing/late-fees';
import { BookingForm, CancelReservationButton, type AmenityLite } from './booking-form';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ReservationRow = {
  id: string;
  reservation_date: string;
  start_time: string;
  end_time: string;
  status: string;
  total_cents: number | string;
  refund_cents: number | string;
  amenities: { name?: string } | null;
  units: { code?: string } | null;
};

const STATUS_LABELS: Record<string, string> = {
  confirmed: 'Confirmada',
  pending_payment: 'Pendiente de pago',
  cancelled: 'Cancelada',
};

/** Reservas del residente: disponibilidad, reserva con tarifa y cancelación (US8). */
export default async function ResidentReservationsPage({
  params,
}: {
  params: Promise<{ community: string }>;
}) {
  const { community } = await params;
  if (!isSupabaseConfigured() || !UUID_RE.test(community)) {
    return (
      <main className="mx-auto max-w-2xl px-5 py-10">
        <h1 className="font-serif text-3xl tracking-tight">Reservas</h1>
        <p className="mt-2 text-sm text-muted">Modo demostración: Supabase no está configurado.</p>
      </main>
    );
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) notFound();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/mi-espacio/${community}/reservas`)}`);
  const membership = await getCommunityMembership(supabase, user.id, community);
  if (!membership) notFound();

  const [communityResult, amenitiesResult, reservationsResult] = await Promise.all([
    supabase.from('communities').select('name, currency').eq('id', community).maybeSingle(),
    supabase
      .from('amenities')
      .select('id, name, fee_cents, open_hour, close_hour, advance_hours, cancellation_hours, max_hours')
      .eq('community_id', community)
      .order('name'),
    supabase
      .from('reservations')
      .select(
        'id, reservation_date, start_time, end_time, status, total_cents, refund_cents, amenities(name), units(code)',
      )
      .eq('community_id', community)
      .order('reservation_date', { ascending: false })
      .limit(30),
  ]);
  if (!communityResult.data) notFound();
  const communityRow = communityResult.data as unknown as { name: string; currency: string };
  const currency: Currency = communityRow.currency === 'PAB' ? 'PAB' : 'USD';
  const amenities: AmenityLite[] = ((amenitiesResult.data ?? []) as unknown as Array<{
    id: string;
    name: string;
    fee_cents: number | string;
    open_hour: number;
    close_hour: number;
    advance_hours: number;
    cancellation_hours: number;
    max_hours: number;
  }>).map((amenity) => ({
    id: amenity.id,
    name: amenity.name,
    feeCents: Number(amenity.fee_cents),
    openHour: amenity.open_hour,
    closeHour: amenity.close_hour,
    advanceHours: amenity.advance_hours,
    cancellationHours: amenity.cancellation_hours,
    maxHours: amenity.max_hours,
  }));
  const reservations = (reservationsResult.data ?? []) as unknown as ReservationRow[];
  const today = todayInPanama();

  return (
    <main className="mx-auto max-w-2xl px-5 py-10">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
        {communityRow.name} · Áreas comunes
      </p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">Reservas</h1>
      <p className="mt-2 text-sm text-muted">
        Reserva salón, piscina, gimnasio, cancha, BBQ o coworking según las reglas de la PH. Las
        áreas con tarifa quedan pendientes hasta confirmar el pago.
      </p>

      <div className="mt-4">
        <BookingForm communityId={community} amenities={amenities} />
      </div>

      <section className="mt-6">
        <h2 className="font-serif text-xl tracking-tight">Mis reservas</h2>
        {reservations.length === 0 ? (
          <p className="mt-2 text-sm text-muted" data-testid="resident-reservations-empty">
            Aún no tienes reservas.
          </p>
        ) : (
          <div className="mt-3 space-y-2">
            {reservations.map((reservation) => {
              const cancellable =
                (reservation.status === 'confirmed' || reservation.status === 'pending_payment') &&
                reservation.reservation_date >= today;
              return (
                <div
                  key={reservation.id}
                  className="rounded-lg border border-line bg-surface/50 px-3 py-2"
                  data-testid="resident-reservation-row"
                  data-reservation-id={reservation.id}
                  data-status={reservation.status}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-foreground">
                      {reservation.amenities?.name ?? 'Área común'}
                    </p>
                    <span className="font-mono text-[11px] text-muted">
                      {reservation.reservation_date} · {reservation.start_time}–{reservation.end_time}
                      {reservation.units?.code ? ` · ${reservation.units.code}` : ''}
                    </span>
                    <span className="ml-auto text-xs font-semibold" data-testid="resident-reservation-status">
                      {STATUS_LABELS[reservation.status] ?? reservation.status}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-muted">
                    <span>Tarifa: {formatCents(Number(reservation.total_cents), currency)}</span>
                    {Number(reservation.refund_cents) > 0 ? (
                      <span>Devolución a favor: {formatCents(Number(reservation.refund_cents), currency)}</span>
                    ) : null}
                    {cancellable ? <CancelReservationButton reservationId={reservation.id} /> : null}
                  </div>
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
