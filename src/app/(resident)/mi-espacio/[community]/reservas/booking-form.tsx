'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

export interface AmenityLite {
  id: string;
  name: string;
  feeCents: number;
  openHour: number;
  closeHour: number;
  advanceHours: number;
  cancellationHours: number;
  maxHours: number;
}

function pad(hour: number): string {
  return String(hour).padStart(2, '0');
}

/** Formulario de reserva: área, fecha y bloque de 2 horas (US8 / FR-044–FR-045). */
export function BookingForm({
  communityId,
  amenities,
}: {
  communityId: string;
  amenities: AmenityLite[];
}) {
  const router = useRouter();
  const [amenityId, setAmenityId] = useState(amenities[0]?.id ?? '');
  const selected = amenities.find((amenity) => amenity.id === amenityId) ?? amenities[0];
  const slots = useMemo(() => {
    if (!selected) return [];
    const result: Array<{ start: string; end: string }> = [];
    for (let hour = selected.openHour; hour + 2 <= selected.closeHour; hour += 2) {
      result.push({
        start: `${pad(hour)}:00`,
        end: hour + 2 >= 24 ? '23:59' : `${pad(hour + 2)}:00`,
      });
    }
    return result;
  }, [selected]);
  const [date, setDate] = useState('');
  const [startTime, setStartTime] = useState(slots[0]?.start ?? '10:00');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null);

  const endTime = slots.find((slot) => slot.start === startTime)?.end ?? '';

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    setCheckoutUrl(null);
    try {
      const response = await fetch(`/api/communities/${communityId}/reservations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          amenity_id: selected.id,
          date,
          start_time: startTime,
          end_time: endTime,
        }),
      });
      const data = (await response.json().catch(() => null)) as
        | {
            reservation?: { reservation_id: string; status: string; total_cents: number };
            error?: { message?: string };
          }
        | null;
      if (!response.ok || !data?.reservation) {
        setError(data?.error?.message ?? 'No se pudo crear la reserva');
        return;
      }
      const reservation = data.reservation;
      if (reservation.status === 'pending_payment') {
        const linkResponse = await fetch(`/api/reservations/${reservation.reservation_id}/payment-link`, {
          method: 'POST',
        });
        const linkData = (await linkResponse.json().catch(() => null)) as
          | { checkout_url?: string; error?: { message?: string } }
          | null;
        if (!linkResponse.ok || !linkData?.checkout_url) {
          setMessage('Reserva pendiente de pago.');
          setError(linkData?.error?.message ?? 'No se pudo generar el enlace de pago');
          router.refresh();
          return;
        }
        setMessage('Reserva pendiente de pago: completa el pago para confirmarla.');
        setCheckoutUrl(linkData.checkout_url);
      } else {
        setMessage('Reserva confirmada.');
      }
      router.refresh();
    } catch {
      setError('Error de red al reservar');
    } finally {
      setBusy(false);
    }
  }

  if (amenities.length === 0) {
    return (
      <p className="text-sm text-muted" data-testid="booking-empty">
        No hay áreas comunes configuradas en esta PH.
      </p>
    );
  }

  return (
    <form onSubmit={submit} className="rounded-lg border border-line px-3 py-3" data-testid="booking-form">
      <p className="text-sm font-semibold text-foreground">Reservar un área común</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        <label className="text-xs text-muted">
          Área
          <select
            value={amenityId}
            onChange={(event) => {
              setAmenityId(event.target.value);
              const next = amenities.find((amenity) => amenity.id === event.target.value);
              if (next) setStartTime(`${pad(next.openHour)}:00`);
            }}
            data-testid="booking-amenity"
            className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-foreground"
          >
            {amenities.map((amenity) => (
              <option key={amenity.id} value={amenity.id}>
                {amenity.name}
                {amenity.feeCents > 0 ? ` · US$ ${(amenity.feeCents / 100).toFixed(2)}` : ' · gratis'}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-muted">
          Fecha
          <input
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
            data-testid="booking-date"
            className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-foreground"
          />
        </label>
        <label className="text-xs text-muted">
          Horario (2 h)
          <select
            value={startTime}
            onChange={(event) => setStartTime(event.target.value)}
            data-testid="booking-start"
            className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-foreground"
          >
            {slots.map((slot) => (
              <option key={slot.start} value={slot.start}>
                {slot.start}–{slot.end}
              </option>
            ))}
          </select>
        </label>
      </div>
      {selected ? (
        <p className="mt-2 text-[11px] text-muted">
          Reglas: {selected.openHour}:00–{selected.closeHour}:00 · máx. {selected.maxHours} h · anticipación{' '}
          {selected.advanceHours} h · cancelación hasta {selected.cancellationHours} h antes · sin cargos vencidos.
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={busy || date === ''}
          data-testid="booking-submit"
          className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
        >
          {busy ? 'Reservando…' : 'Reservar'}
        </button>
        {message ? (
          <span className="text-xs text-mint" data-testid="booking-message">
            {message}
          </span>
        ) : null}
        {checkoutUrl ? (
          <a
            href={checkoutUrl}
            data-testid="pay-reservation-link"
            className="rounded-md bg-mint px-3 py-1.5 text-xs font-semibold text-[#071C2C] hover:opacity-90"
          >
            Pagar reserva →
          </a>
        ) : null}
        {error ? (
          <span className="text-xs text-coral" data-testid="booking-error">
            {error}
          </span>
        ) : null}
      </div>
    </form>
  );
}

/** Botón para cancelar una reserva propia dentro del plazo permitido. */
export function CancelReservationButton({ reservationId }: { reservationId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function cancel() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/reservations/${reservationId}/cancel`, { method: 'POST' });
      const data = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!response.ok) {
        setError(data?.error?.message ?? 'No se pudo cancelar la reserva');
        return;
      }
      router.refresh();
    } catch {
      setError('Error de red al cancelar');
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex items-center gap-1.5">
      <button
        type="button"
        disabled={busy}
        onClick={() => void cancel()}
        data-testid="cancel-reservation-button"
        className="rounded-md border border-line px-2 py-0.5 text-[11px] font-semibold text-foreground hover:bg-primary/10 disabled:opacity-50"
      >
        {busy ? '…' : 'Cancelar'}
      </button>
      {error ? (
        <span className="text-[11px] text-coral" data-testid="cancel-reservation-error">
          {error}
        </span>
      ) : null}
    </span>
  );
}
