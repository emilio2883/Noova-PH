/** Calendario mensual de reservas (FR-044): rejilla lunes→domingo en fechas ISO. */

export interface CalendarReservation {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  status: string;
  amenityName: string;
}

export interface CalendarCell {
  date: string | null;
  day: number | null;
  items: CalendarReservation[];
}

export function monthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function parseMonthKey(
  value: string | undefined | null,
  fallbackYear: number,
  fallbackMonth: number,
): { year: number; month: number } {
  const match = /^(\d{4})-(\d{2})$/.exec((value ?? '').trim());
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    if (year >= 2000 && year <= 2100 && month >= 1 && month <= 12) return { year, month };
  }
  return { year: fallbackYear, month: fallbackMonth };
}

export function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const zeroBased = year * 12 + (month - 1) + delta;
  return { year: Math.floor(zeroBased / 12), month: (zeroBased % 12) + 1 };
}

function isoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Construye la rejilla del mes (semanas completas, lunes primero). Las celdas
 * fuera del mes van con `date: null`; las reservas se agrupan por fecha.
 */
export function buildMonthCalendar(
  year: number,
  month: number,
  reservations: readonly CalendarReservation[],
): CalendarCell[] {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new RangeError('Año inválido');
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new RangeError('Mes inválido');

  const byDate = new Map<string, CalendarReservation[]>();
  for (const reservation of reservations) {
    const list = byDate.get(reservation.date) ?? [];
    list.push(reservation);
    byDate.set(reservation.date, list);
  }
  for (const list of byDate.values()) {
    list.sort((a, b) => a.startTime.localeCompare(b.startTime));
  }

  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); // 0 = domingo
  const leading = (firstWeekday + 6) % 7; // lunes = 0
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: CalendarCell[] = [];
  for (let index = 0; index < leading; index += 1) {
    cells.push({ date: null, day: null, items: [] });
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = isoDate(year, month, day);
    cells.push({ date, day, items: byDate.get(date) ?? [] });
  }
  while (cells.length % 7 !== 0) cells.push({ date: null, day: null, items: [] });
  return cells;
}
