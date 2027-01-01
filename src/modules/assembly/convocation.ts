import { DomainValidationError } from '@/lib/errors';

/**
 * Convocatoria a asamblea (Ley 284 de 2022): la convocatoria debe notificarse
 * con 10–20 días de anticipación; la segunda convocatoria se celebra el mismo
 * día, una hora después, con el quórum que fije el reglamento (la ley exige
 * quórum de mayoría en primera convocatoria). El texto no inventa artículos:
 * cita la ley y remite al reglamento de copropiedad.
 */

export const NOTICE_DAYS_MIN = 10;
export const NOTICE_DAYS_MAX = 20;

export interface ConvocationInput {
  communityName: string;
  assemblyDate: string; // YYYY-MM-DD (hora de Panamá)
  assemblyTime: string; // HH:MM
  noticeDays: number;
  location: string;
  agenda: string[];
}

export interface ConvocationComputed {
  assemblyAtIso: string;
  secondCallAtIso: string;
  callDate: string;
  noticeDays: number;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function isValidIsoDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const parts = value.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

export function validateConvocation(input: ConvocationInput): string[] {
  const errors: string[] = [];
  if (!input.communityName || input.communityName.trim().length < 3) {
    errors.push('Nombre de la PH requerido');
  }
  if (!isValidIsoDate(input.assemblyDate)) errors.push('Fecha de asamblea inválida (YYYY-MM-DD)');
  if (!TIME_RE.test(input.assemblyTime)) errors.push('Hora de asamblea inválida (HH:MM)');
  if (
    !Number.isInteger(input.noticeDays) ||
    input.noticeDays < NOTICE_DAYS_MIN ||
    input.noticeDays > NOTICE_DAYS_MAX
  ) {
    errors.push(`La anticipación debe estar entre ${NOTICE_DAYS_MIN} y ${NOTICE_DAYS_MAX} días (Ley 284)`);
  }
  if (!input.location || input.location.trim().length < 2) errors.push('Lugar requerido');
  const agenda = (input.agenda ?? []).map((item) => item.trim()).filter(Boolean);
  if (agenda.length === 0 || agenda.some((item) => item.length < 3)) {
    errors.push('La agenda requiere al menos un punto de 3 caracteres');
  }
  return errors;
}

export function computeConvocation(input: ConvocationInput): ConvocationComputed {
  const errors = validateConvocation(input);
  if (errors.length > 0) throw new DomainValidationError('convocation', errors.join('; '));
  const assemblyAt = new Date(`${input.assemblyDate}T${input.assemblyTime}:00-05:00`);
  const secondCall = new Date(assemblyAt.getTime() + 3_600_000);
  const parts = input.assemblyDate.split('-');
  const callDate = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
  callDate.setUTCDate(callDate.getUTCDate() - input.noticeDays);
  return {
    assemblyAtIso: assemblyAt.toISOString(),
    secondCallAtIso: secondCall.toISOString(),
    callDate: callDate.toISOString().slice(0, 10),
    noticeDays: input.noticeDays,
  };
}

export function buildConvocationText(input: ConvocationInput, computed: ConvocationComputed): string {
  const agenda = input.agenda.map((item) => item.trim()).filter(Boolean);
  const lines = [
    `CONVOCATORIA A ASAMBLEA DE PROPIETARIOS — ${input.communityName.trim()}`,
    '',
    `En cumplimiento de la Ley 284 de 2022 (régimen de propiedad horizontal) y del reglamento de copropiedad de la PH, se convoca a los propietarios a la Asamblea que se celebrará el ${input.assemblyDate} a las ${input.assemblyTime} (hora de Panamá) en ${input.location.trim()}.`,
    '',
    `La presente convocatoria se notifica con ${computed.noticeDays} días de anticipación (fecha de convocatoria: ${computed.callDate}).`,
    '',
    'AGENDA',
    ...agenda.map((item, index) => `${index + 1}. ${item}`),
    '',
    'QUÓRUM Y SEGUNDA CONVOCATORIA',
    'La asamblea se instalará en primera convocatoria con el quórum de mayoría que establece la ley y el reglamento de copropiedad. De no alcanzarse, se celebrará en segunda convocatoria el mismo día, una hora después, en el mismo lugar, con los propietarios presentes conforme a la ley y al reglamento.',
    '',
    'Se recomienda a los propietarios asistir con documento de identidad y, en caso de representación, con poder escrito.',
    '',
    `Fecha de emisión: ${computed.callDate}`,
    'Administración de la PH',
  ];
  return lines.join('\n');
}
