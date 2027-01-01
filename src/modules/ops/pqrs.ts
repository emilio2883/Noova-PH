/**
 * Dominio PQRS (US7 / FR-042–FR-043): prioridad sugerida, SLA por prioridad,
 * transiciones de estado, encuesta de satisfacción y su KPI. Funciones puras
 * espejo de las RPC de `0010_ops.sql`.
 */
export const TICKET_STATUSES = ['open', 'in_progress', 'resolved', 'closed'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const TICKET_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];

export const TICKET_CATEGORIES = [
  'plomería',
  'electricidad',
  'ascensor',
  'aseo',
  'convivencia',
  'seguridad',
  'areas_comunes',
  'general',
] as const;

export const SLA_HOURS: Record<TicketPriority, number> = {
  urgent: 8,
  high: 24,
  normal: 72,
  low: 120,
};

export const SURVEY_DELAY_HOURS = 24;

export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  open: 'Abierto',
  in_progress: 'En progreso',
  resolved: 'Resuelto',
  closed: 'Cerrado',
};

export const TICKET_PRIORITY_LABELS: Record<TicketPriority, string> = {
  low: 'Baja',
  normal: 'Normal',
  high: 'Alta',
  urgent: 'Urgente',
};

const HIGH_PRIORITY_CATEGORIES = new Set(['ascensor', 'electricidad', 'seguridad']);
const HIGH_PRIORITY_PATTERN = /(urgente|emergencia|fuga|sin luz|atrapad|incendio|inundaci)/i;

/** Prioridad sugerida a partir de categoría y texto (espejo de suggest_ticket_priority). */
export function suggestTicketPriority(category: string | null | undefined, description: string): TicketPriority {
  const normalized = (category ?? '').trim().toLowerCase();
  if (HIGH_PRIORITY_CATEGORIES.has(normalized) || HIGH_PRIORITY_PATTERN.test(description)) {
    return 'high';
  }
  return 'normal';
}

export function slaHoursForPriority(priority: TicketPriority): number {
  return SLA_HOURS[priority] ?? SLA_HOURS.normal;
}

/** Fecha/hora límite de SLA (ISO) para una prioridad. */
export function slaDueAt(priority: TicketPriority, from: Date = new Date()): string {
  return new Date(from.getTime() + slaHoursForPriority(priority) * 3_600_000).toISOString();
}

/** Transiciones permitidas (espejo de ticket_change_status). */
export function isValidTicketTransition(from: TicketStatus, to: TicketStatus): boolean {
  if (from === to) return true;
  if (from === 'open') return to === 'in_progress' || to === 'resolved';
  if (from === 'in_progress') return to === 'open' || to === 'resolved';
  if (from === 'resolved') return to === 'in_progress' || to === 'closed';
  if (from === 'closed') return to === 'open';
  return false;
}

export function isTicketClosedForSurvey(
  closedAt: string | null | undefined,
  now: Date = new Date(),
  delayHours: number = SURVEY_DELAY_HOURS,
): boolean {
  if (!closedAt) return false;
  const closed = Date.parse(closedAt);
  if (Number.isNaN(closed)) return false;
  return now.getTime() - closed >= delayHours * 3_600_000;
}

/** KPI de satisfacción: promedio en centésimas (entero, sin float). */
export function satisfactionKpi(scores: readonly number[]): {
  responses: number;
  averageHundredths: number;
} {
  const valid = scores.filter((score) => Number.isInteger(score) && score >= 1 && score <= 5);
  if (valid.length === 0) return { responses: 0, averageHundredths: 0 };
  const total = valid.reduce((sum, score) => sum + score, 0);
  return {
    responses: valid.length,
    averageHundredths: Math.round((total * 100) / valid.length),
  };
}
