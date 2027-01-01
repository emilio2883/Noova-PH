import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getCommunityMembership } from '@/lib/api/community-access';
import { formatCents, type Currency } from '@/lib/money';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { AmenitySettingsForm } from './amenity-settings';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VIEW_ROLES = ['org_admin', 'admin', 'staff', 'board_member'];
const MANAGE_ROLES = ['org_admin', 'admin', 'staff'];

type AmenityRow = {
  id: string;
  name: string;
  capacity: number;
  fee_cents: number | string;
  open_hour: number;
  close_hour: number;
  advance_hours: number;
  cancellation_hours: number;
  max_hours: number;
  refund_policy: string;
};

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
  people: { full_name?: string } | null;
};

const STATUS_LABELS: Record<string, string> = {
  confirmed: 'Confirmada',
  pending_payment: 'Pendiente de pago',
  cancelled: 'Cancelada',
};

/** Administración de áreas comunes y reservas (US8 / FR-044–FR-045). */
export default async function AdminReservationsPage({
  params,
}: {
  params: Promise<{ community: string }>;
}) {
  const { community } = await params;
  if (!isSupabaseConfigured() || !UUID_RE.test(community)) {
    return (
      <div className="mx-auto max-w-4xl">
        <h1 className="font-serif text-3xl tracking-tight">Reservas</h1>
        <p className="mt-2 text-sm text-muted">Modo demostración: Supabase no está configurado.</p>
      </div>
    );
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) notFound();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/admin/${community}/reservas`)}`);
  const membership = await getCommunityMembership(supabase, user.id, community);
  if (!membership) notFound();
  if (!VIEW_ROLES.includes(membership.role)) redirect(`/mi-espacio/${community}/reservas`);
  const canManage = MANAGE_ROLES.includes(membership.role);

  const [{ data: communityData }, { data: amenitiesData }, { data: reservationsData }] = await Promise.all([
    supabase.from('communities').select('name, currency').eq('id', community).maybeSingle(),
    supabase
      .from('amenities')
      .select('id, name, capacity, fee_cents, open_hour, close_hour, advance_hours, cancellation_hours, max_hours, refund_policy')
      .eq('community_id', community)
      .order('name'),
    supabase
      .from('reservations')
      .select(
        'id, reservation_date, start_time, end_time, status, total_cents, refund_cents, amenities(name), units(code), people(full_name)',
      )
      .eq('community_id', community)
      .order('reservation_date', { ascending: false })
      .limit(60),
  ]);
  if (!communityData) notFound();
  const communityRow = communityData as unknown as { name: string; currency: string };
  const currency: Currency = communityRow.currency === 'PAB' ? 'PAB' : 'USD';
  const amenities = (amenitiesData ?? []) as unknown as AmenityRow[];
  const reservations = (reservationsData ?? []) as unknown as ReservationRow[];

  return (
    <div className="mx-auto max-w-5xl">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
        {communityRow.name} · Áreas comunes
      </p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">Reservas y áreas comunes</h1>
      <p className="mt-2 text-sm text-muted">
        Reglas por área: tarifa, horario, anticipación, máximo de horas, morosidad y política de
        cancelación. Las reservas con tarifa quedan pendientes hasta confirmar el pago.
      </p>

      <section className="mt-5 space-y-3">
        <h2 className="font-serif text-xl tracking-tight">Reglas por área</h2>
        {amenities.map((amenity) => (
          <div key={amenity.id}>
            {canManage ? (
              <AmenitySettingsForm communityId={community} amenity={amenity} />
            ) : (
              <div className="rounded-lg border border-line px-3 py-2 text-sm">
                {amenity.name} · tarifa {formatCents(Number(amenity.fee_cents), currency)} ·{' '}
                {String(amenity.open_hour).padStart(2, '0')}:00–{String(amenity.close_hour).padStart(2, '0')}:00 · máx.{' '}
                {amenity.max_hours} h
              </div>
            )}
          </div>
        ))}
      </section>

      <section className="mt-8">
        <h2 className="font-serif text-xl tracking-tight">Reservas</h2>
        {reservations.length === 0 ? (
          <p className="mt-2 text-sm text-muted" data-testid="reservations-empty">
            Aún no hay reservas registradas.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto rounded-lg border border-line" tabIndex={0}>
            <table className="w-full text-left text-sm" data-testid="reservations-table">
              <thead className="bg-surface/70 text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-3 py-2">Área</th>
                  <th className="px-3 py-2">Fecha</th>
                  <th className="px-3 py-2">Horario</th>
                  <th className="px-3 py-2">Unidad</th>
                  <th className="px-3 py-2">Residente</th>
                  <th className="px-3 py-2">Tarifa</th>
                  <th className="px-3 py-2">Estado</th>
                </tr>
              </thead>
              <tbody>
                {reservations.map((reservation) => (
                  <tr
                    key={reservation.id}
                    className="border-t border-line/70"
                    data-testid="reservation-row"
                    data-status={reservation.status}
                  >
                    <td className="px-3 py-2">{reservation.amenities?.name ?? '—'}</td>
                    <td className="px-3 py-2 font-mono text-xs">{reservation.reservation_date}</td>
                    <td className="px-3 py-2 font-mono text-xs">
                      {reservation.start_time}–{reservation.end_time}
                    </td>
                    <td className="px-3 py-2 text-xs">{reservation.units?.code ?? '—'}</td>
                    <td className="px-3 py-2 text-xs">{reservation.people?.full_name ?? '—'}</td>
                    <td className="px-3 py-2 tabular-nums">{formatCents(Number(reservation.total_cents), currency)}</td>
                    <td className="px-3 py-2 text-xs">
                      {STATUS_LABELS[reservation.status] ?? reservation.status}
                      {Number(reservation.refund_cents) > 0
                        ? ` · devolución ${formatCents(Number(reservation.refund_cents), currency)}`
                        : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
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
