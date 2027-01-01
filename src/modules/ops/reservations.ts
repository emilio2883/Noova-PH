/**
 * Dominio de reservas de áreas comunes (US8 / FR-044–FR-045): bloques del día,
 * validación de reglas (horario, duración, anticipación, morosidad, solape) y
 * cotización de cancelación/devolución. Funciones puras espejo de las RPC
 * `book_reservation` y `cancel_reservation` de `0010_ops.sql`.
 */
export interface AmenityRules {
  openHour: number;
  closeHour: number;
  maxHours: number;
  advanceHours: number;
  feeCents: number;
  cancellationHours: number;
  refundPolicy: 'credit' | 'none';
  refundPctBps: number;
}

export interface ExistingBooking {
  startTime: string;
  endTime: string;
}

export type BookingRejectionCode =
  | 'PAST'
  | 'FORMAT'
  | 'DURATION'
  | 'HORIZON'
  | 'ADVANCE'
  | 'OVERDUE'
  | 'CONFLICT'
  | 'NO_UNIT';

export type BookingCheck =
  | { ok: true; totalCents: number; status: 'confirmed' | 'pending_payment' }
  | { ok: false; code: BookingRejectionCode; message: string };

const TIME_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

export function timeToMinutes(time: string): number | null {
  if (!TIME_RE.test(time)) return null;
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

export function minutesToTime(minutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, minutes));
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
}

export function addHoursToTime(time: string, hours: number): string | null {
  const minutes = timeToMinutes(time);
  if (minutes === null) return null;
  return minutesToTime(minutes + hours * 60);
}

export function daysBetween(fromDate: string, toDate: string): number {
  const from = Date.parse(`${fromDate}T00:00:00Z`);
  const to = Date.parse(`${toDate}T00:00:00Z`);
  if (Number.isNaN(from) || Number.isNaN(to)) return 0;
  return Math.round((to - from) / 86_400_000);
}

/** Partes de "ahora" en America/Panama (UTC-5 fijo): fecha YYYY-MM-DD y minutos del día. */
export function panamaNowParts(now: Date = new Date()): { date: string; minutes: number } {
  const shifted = new Date(now.getTime() - 5 * 3_600_000);
  const date = shifted.toISOString().slice(0, 10);
  const minutes = shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
  return { date, minutes };
}

export interface DaySlot {
  start: string;
  end: string;
  available: boolean;
}

/** Bloques de 2 horas del día con disponibilidad (p. ej. 08–10 … 20–22). */
export function buildDaySlots(
  openHour: number,
  closeHour: number,
  bookings: readonly ExistingBooking[],
  stepHours = 2,
): DaySlot[] {
  const slots: DaySlot[] = [];
  for (let hour = openHour; hour + stepHours <= closeHour; hour += stepHours) {
    const start = minutesToTime(hour * 60);
    const end = minutesToTime((hour + stepHours) * 60);
    const available = !bookings.some((booking) => booking.startTime < end && booking.endTime > start);
    slots.push({ start, end, available });
  }
  return slots;
}

export interface BookingValidationInput {
  date: string;
  startTime: string;
  endTime: string;
  rules: AmenityRules;
  today: string;
  nowMinutes: number;
  hasOverdue: boolean;
  hasUnit: boolean;
  existing: readonly ExistingBooking[];
}

export function validateBooking(input: BookingValidationInput): BookingCheck {
  const { date, startTime, endTime, rules, today, nowMinutes } = input;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { ok: false, code: 'FORMAT', message: 'Fecha inválida (YYYY-MM-DD)' };
  }
  const start = timeToMinutes(startTime);
  const end = timeToMinutes(endTime);
  if (start === null || end === null) {
    return { ok: false, code: 'FORMAT', message: 'Formato de hora inválido (HH:MM)' };
  }
  if (end <= start) {
    return { ok: false, code: 'FORMAT', message: 'La hora de fin debe ser mayor a la de inicio' };
  }
  if (end - start > rules.maxHours * 60) {
    return { ok: false, code: 'DURATION', message: `La reserva supera el máximo de ${rules.maxHours} horas` };
  }
  if (start < rules.openHour * 60 || end > rules.closeHour * 60) {
    return {
      ok: false,
      code: 'HORIZON',
      message: `Fuera del horario de ${String(rules.openHour).padStart(2, '0')}:00 a ${String(rules.closeHour).padStart(2, '0')}:00`,
    };
  }
  if (date < today) {
    return { ok: false, code: 'PAST', message: 'No se puede reservar en el pasado' };
  }
  const startAbsoluteMinutes = daysBetween(today, date) * 1440 + start;
  if (startAbsoluteMinutes - nowMinutes < rules.advanceHours * 60) {
    return {
      ok: false,
      code: 'ADVANCE',
      message: `Se requiere ${rules.advanceHours} h de anticipación`,
    };
  }
  if (input.hasOverdue) {
    return {
      ok: false,
      code: 'OVERDUE',
      message: 'La unidad tiene cargos vencidos; ponte al día para reservar',
    };
  }
  if (input.existing.some((booking) => booking.startTime < endTime && booking.endTime > startTime)) {
    return { ok: false, code: 'CONFLICT', message: 'El área no está disponible en ese horario' };
  }
  if (rules.feeCents > 0 && !input.hasUnit) {
    return { ok: false, code: 'NO_UNIT', message: 'Se requiere una unidad para reservas con tarifa' };
  }
  return {
    ok: true,
    totalCents: rules.feeCents,
    status: rules.feeCents > 0 ? 'pending_payment' : 'confirmed',
  };
}

export interface CancellationQuoteInput {
  date: string;
  startTime: string;
  rules: AmenityRules;
  today: string;
  nowMinutes: number;
  paidCents: number;
  chargeAmountCents: number;
}

export interface CancellationQuote {
  allowed: boolean;
  reason: string | null;
  refundCents: number;
  unpaidCents: number;
}

/** Cotiza la cancelación: plazo permitido y devolución (saldo a favor) según política. */
export function quoteCancellation(input: CancellationQuoteInput): CancellationQuote {
  const start = timeToMinutes(input.startTime);
  if (start === null) {
    return { allowed: false, reason: 'Hora de inicio inválida', refundCents: 0, unpaidCents: 0 };
  }
  const startAbsolute = daysBetween(input.today, input.date) * 1440 + start;
  const unpaidCents = Math.max(0, input.chargeAmountCents - input.paidCents);
  if (startAbsolute - input.nowMinutes < input.rules.cancellationHours * 60) {
    return {
      allowed: false,
      reason: `Fuera del plazo de cancelación (${input.rules.cancellationHours} h antes)`,
      refundCents: 0,
      unpaidCents,
    };
  }
  let refundCents = 0;
  if (input.paidCents > 0 && input.rules.refundPolicy === 'credit') {
    refundCents = Math.floor((input.paidCents * input.rules.refundPctBps) / 10_000);
  }
  return { allowed: true, reason: null, refundCents, unpaidCents };
}
