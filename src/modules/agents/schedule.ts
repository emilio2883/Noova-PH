/**
 * Horario de atención de los agentes por PH (FR-049). Si el horario está
 * habilitado, fuera de la ventana el asistente no llama al LLM ni consume
 * créditos: responde con `AI_OFF_HOURS_REPLY` y deriva a los canales humanos.
 */

export interface AgentSchedule {
  enabled: boolean;
  startHour: number;
  endHour: number;
}

export const AI_OFF_HOURS_REPLY =
  'El asistente de IA atiende fuera de su horario en este momento. Déjanos tu mensaje o contacta a administración por los canales habituales; te responderemos apenas abra el horario de atención.';

export function isValidHour(hour: number): boolean {
  return Number.isInteger(hour) && hour >= 0 && hour <= 24;
}

export function isValidSchedule(schedule: AgentSchedule): boolean {
  return (
    typeof schedule.enabled === 'boolean' &&
    Number.isInteger(schedule.startHour) &&
    Number.isInteger(schedule.endHour) &&
    schedule.startHour >= 0 &&
    schedule.startHour <= 23 &&
    schedule.endHour >= 1 &&
    schedule.endHour <= 24 &&
    schedule.endHour > schedule.startHour
  );
}

/** Hora local (0–23) en la zona horaria indicada (por defecto Panama). */
export function localHourInZone(now: Date, timezone: string = 'America/Panama'): number {
  let hour = Number.NaN;
  try {
    const formatted = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(now);
    hour = Number.parseInt(formatted, 10);
  } catch {
    const formatted = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'America/Panama',
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(now);
    hour = Number.parseInt(formatted, 10);
  }
  return Number.isInteger(hour) ? Math.min(23, Math.max(0, hour)) : 0;
}

/** ¿Está el asistente dentro de su horario de atención en `now`? */
export function isWithinAgentHours(
  schedule: AgentSchedule,
  now: Date,
  timezone: string = 'America/Panama',
): boolean {
  if (!schedule.enabled) return true;
  if (!isValidSchedule(schedule)) return true;
  const hour = localHourInZone(now, timezone);
  return hour >= schedule.startHour && hour < schedule.endHour;
}

export function scheduleLabel(schedule: AgentSchedule): string {
  if (!schedule.enabled) return 'Sin restricción horaria (24/7)';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(schedule.startHour)}:00–${pad(schedule.endHour)}:00 (hora de Panamá)`;
}
