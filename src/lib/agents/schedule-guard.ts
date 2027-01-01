import { DomainValidationError } from '@/lib/errors';

/** Validación del PATCH /api/agent-settings (FR-049/FR-050). */

export interface AgentSettingsUpdateInput {
  paused?: boolean;
  monthly_credit_cents?: number;
  agent_hours_enabled?: boolean;
  agent_hours_start?: number;
  agent_hours_end?: number;
}

export interface AgentSettingsUpdate {
  paused?: boolean;
  monthly_credit_cents?: number;
  agent_hours_enabled?: boolean;
  agent_hours_start?: number;
  agent_hours_end?: number;
}

export function validateScheduleInput(input: AgentSettingsUpdateInput): AgentSettingsUpdate {
  const update: AgentSettingsUpdate = {};
  if (input.paused !== undefined) {
    if (typeof input.paused !== 'boolean') {
      throw new DomainValidationError('paused', 'paused debe ser booleano');
    }
    update.paused = input.paused;
  }
  if (input.monthly_credit_cents !== undefined) {
    const credit = Number(input.monthly_credit_cents);
    if (!Number.isInteger(credit) || credit < 0 || credit > 10_000_000) {
      throw new DomainValidationError('monthly_credit_cents', 'Crédito mensual inválido');
    }
    update.monthly_credit_cents = credit;
  }
  if (input.agent_hours_enabled !== undefined) {
    if (typeof input.agent_hours_enabled !== 'boolean') {
      throw new DomainValidationError('agent_hours_enabled', 'agent_hours_enabled debe ser booleano');
    }
    update.agent_hours_enabled = input.agent_hours_enabled;
  }
  if (input.agent_hours_start !== undefined) {
    const start = Number(input.agent_hours_start);
    if (!Number.isInteger(start) || start < 0 || start > 23) {
      throw new DomainValidationError('agent_hours_start', 'Hora de inicio inválida (0–23)');
    }
    update.agent_hours_start = start;
  }
  if (input.agent_hours_end !== undefined) {
    const end = Number(input.agent_hours_end);
    if (!Number.isInteger(end) || end < 1 || end > 24) {
      throw new DomainValidationError('agent_hours_end', 'Hora de fin inválida (1–24)');
    }
    update.agent_hours_end = end;
  }
  return update;
}

/** El orden start < end solo se valida cuando ambos vienen en el PATCH. */
export function satisfiesSchedule(update: AgentSettingsUpdate): boolean {
  if (update.agent_hours_start === undefined || update.agent_hours_end === undefined) return true;
  return update.agent_hours_end > update.agent_hours_start;
}
