import { describe, expect, it } from 'vitest';
import { DomainValidationError } from '@/lib/errors';
import {
  AI_OFF_HOURS_REPLY,
  isWithinAgentHours,
  isValidHour,
  isValidSchedule,
  localHourInZone,
  scheduleLabel,
} from '@/modules/agents/schedule';
import { normalizePlate, validateVehicle } from '@/modules/communities/vehicles';
import { resolveFeePayer } from '@/modules/payments/fees';
import { PLAN_CATALOG, SAAS_PLANS, FREE_UNIT_LIMIT, TRIAL_DAYS, computeSubscription, isSaasPlan, planLabel } from '@/modules/saas/plans';
import { satisfiesSchedule, validateScheduleInput } from '@/lib/agents/schedule-guard';

describe('P2 — planes SaaS (FR-060)', () => {
  it('catálogo: Free 15 unidades / Pro 1,20 / Volumen 0,90 desde 100', () => {
    expect(SAAS_PLANS).toEqual(['free', 'pro', 'volume']);
    expect(PLAN_CATALOG.free).toMatchObject({ pricePerUnitCents: 0, unitLimit: 15 });
    expect(PLAN_CATALOG.pro).toMatchObject({ pricePerUnitCents: 120, unitLimit: null });
    expect(PLAN_CATALOG.volume).toMatchObject({ pricePerUnitCents: 90, minUnits: 100, unitLimit: null });
    expect(FREE_UNIT_LIMIT).toBe(15);
    expect(TRIAL_DAYS).toBe(30);
    expect(isSaasPlan('pro')).toBe(true);
    expect(isSaasPlan('enterprise')).toBe(false);
    expect(isSaasPlan(null)).toBe(false);
    expect(planLabel('volume')).toBe('Volumen');
  });

  it('prueba activa: funciones Pro, tarifa 0 y días restantes', () => {
    const now = new Date('2026-06-01T12:00:00.000Z');
    const summary = computeSubscription({
      plan: 'free',
      status: 'trial',
      trialEndsAt: '2026-06-11T12:00:00.000Z',
      activeUnits: 5,
      now,
    });
    expect(summary).toEqual({
      plan: 'free',
      effectivePlan: 'pro',
      inTrial: true,
      trialDaysLeft: 10,
      activeUnits: 5,
      unitLimit: null,
      monthlyFeeCents: 0,
      overLimit: false,
      belowMinimumUnits: false,
      canAddUnits: true,
    });
    const sinFecha = computeSubscription({ plan: 'pro', status: 'trial', trialEndsAt: null, activeUnits: 3, now });
    expect(sinFecha).toMatchObject({ inTrial: true, effectivePlan: 'pro', trialDaysLeft: null });
  });

  it('prueba vencida: Free limita a 15 unidades y marca exceso', () => {
    const now = new Date('2026-06-15T12:00:00.000Z');
    const free = computeSubscription({
      plan: 'free',
      status: 'trial',
      trialEndsAt: '2026-06-01T00:00:00.000Z',
      activeUnits: 20,
      now,
    });
    expect(free).toMatchObject({
      effectivePlan: 'free',
      inTrial: false,
      unitLimit: 15,
      monthlyFeeCents: 0,
      overLimit: true,
      canAddUnits: false,
      trialDaysLeft: null,
    });
    const dentro = computeSubscription({ plan: 'free', status: 'active', trialEndsAt: null, activeUnits: 14, now });
    expect(dentro).toMatchObject({ overLimit: false, canAddUnits: true });
  });

  it('planes de pago: Pro 1,20 y Volumen 0,90 por unidad con aviso de mínimo', () => {
    const now = new Date('2026-06-15T12:00:00.000Z');
    const pro = computeSubscription({ plan: 'pro', status: 'active', trialEndsAt: null, activeUnits: 12, now });
    expect(pro).toMatchObject({ monthlyFeeCents: 1_440, unitLimit: null, canAddUnits: true, belowMinimumUnits: false });
    const volumeOk = computeSubscription({ plan: 'volume', status: 'active', trialEndsAt: null, activeUnits: 120, now });
    expect(volumeOk).toMatchObject({ monthlyFeeCents: 10_800, belowMinimumUnits: false });
    const volumeSmall = computeSubscription({ plan: 'volume', status: 'active', trialEndsAt: null, activeUnits: 80, now });
    expect(volumeSmall).toMatchObject({ monthlyFeeCents: 7_200, belowMinimumUnits: true });
    const raro = computeSubscription({ plan: 'pro', status: 'active', trialEndsAt: null, activeUnits: -3, now });
    expect(raro.activeUnits).toBe(0);
    expect(raro.monthlyFeeCents).toBe(0);
  });
});

describe('P2 — horario de agentes (FR-049)', () => {
  it('hora local por zona horaria con fallback a Panamá', () => {
    const instant = new Date('2026-06-15T15:30:00.000Z');
    expect(localHourInZone(instant)).toBe(10); // UTC-5
    expect(localHourInZone(instant, 'UTC')).toBe(15);
    expect(localHourInZone(instant, 'America/Panama')).toBe(10);
    expect(localHourInZone(instant, 'Zona/Inexistente')).toBe(10);
    expect(localHourInZone(new Date('2026-06-15T05:00:00.000Z'))).toBe(0);
    expect(localHourInZone(new Date('2026-06-15T04:59:00.000Z'))).toBe(23);
  });

  it('dentro/fuera de la ventana; deshabilitado o inválido deja pasar', () => {
    const at10 = new Date('2026-06-15T15:00:00.000Z');
    const schedule = { enabled: true, startHour: 8, endHour: 20 };
    expect(isWithinAgentHours(schedule, at10)).toBe(true);
    expect(isWithinAgentHours({ enabled: true, startHour: 10, endHour: 20 }, at10)).toBe(true);
    expect(isWithinAgentHours({ enabled: true, startHour: 11, endHour: 20 }, at10)).toBe(false);
    expect(isWithinAgentHours({ enabled: true, startHour: 18, endHour: 22 }, at10)).toBe(false);
    expect(isWithinAgentHours({ enabled: false, startHour: 18, endHour: 22 }, at10)).toBe(true);
    expect(isWithinAgentHours({ enabled: true, startHour: 20, endHour: 8 }, at10)).toBe(true); // fail-open
    expect(scheduleLabel(schedule)).toBe('08:00–20:00 (hora de Panamá)');
    expect(scheduleLabel({ enabled: false, startHour: 0, endHour: 24 })).toBe('Sin restricción horaria (24/7)');
    expect(isValidHour(24)).toBe(true);
    expect(isValidHour(25)).toBe(false);
    expect(isValidHour(1.5)).toBe(false);
    expect(isValidSchedule(schedule)).toBe(true);
    expect(isValidSchedule({ enabled: true, startHour: 22, endHour: 22 })).toBe(false);
    expect(AI_OFF_HOURS_REPLY).toContain('fuera de su horario');
  });

  it('validación del PATCH /api/agent-settings', () => {
    expect(
      validateScheduleInput({ agent_hours_enabled: true, agent_hours_start: 8, agent_hours_end: 20, paused: false }),
    ).toEqual({ agent_hours_enabled: true, agent_hours_start: 8, agent_hours_end: 20, paused: false });
    expect(validateScheduleInput({ monthly_credit_cents: 2500 })).toEqual({ monthly_credit_cents: 2500 });
    expect(satisfiesSchedule({ agent_hours_start: 8, agent_hours_end: 20 })).toBe(true);
    expect(satisfiesSchedule({ agent_hours_start: 20, agent_hours_end: 8 })).toBe(false);
    expect(satisfiesSchedule({ agent_hours_start: 8 })).toBe(true);
    expect(satisfiesSchedule({})).toBe(true);
    expect(() => validateScheduleInput({ agent_hours_start: 24 })).toThrow(DomainValidationError);
    expect(() => validateScheduleInput({ agent_hours_end: 0 })).toThrow(DomainValidationError);
    expect(() => validateScheduleInput({ agent_hours_end: 25 })).toThrow(DomainValidationError);
    expect(() => validateScheduleInput({ agent_hours_enabled: 'sí' as unknown as boolean })).toThrow(DomainValidationError);
    expect(() => validateScheduleInput({ monthly_credit_cents: -1 })).toThrow(DomainValidationError);
    expect(() => validateScheduleInput({ paused: 1 as unknown as boolean })).toThrow(DomainValidationError);
  });
});

describe('P2 — vehículos (FR-011)', () => {
  it('normaliza placas: mayúsculas, sin acentos ni símbolos, máx. 12', () => {
    expect(normalizePlate('abc-123')).toBe('ABC-123');
    expect(normalizePlate('  áb 123! ')).toBe('AB123');
    expect(normalizePlate('1234567890abcdef')).toBe('1234567890AB');
  });

  it('valida y limpia campos opcionales', () => {
    expect(validateVehicle({ plate: 'xy-9', kind: 'motorcycle', color: ' Rojo ', brand: '', parkingSpot: 'M-2' })).toEqual({
      plate: 'XY-9',
      kind: 'motorcycle',
      color: 'Rojo',
      brand: null,
      model: null,
      parkingSpot: 'M-2',
      notes: null,
    });
    expect(validateVehicle({ plate: 'AB12' }).kind).toBe('car');
    expect(() => validateVehicle({ plate: 'a' })).toThrow(DomainValidationError);
    expect(() => validateVehicle({ plate: '!!!' })).toThrow(DomainValidationError);
    expect(() => validateVehicle({ plate: 'ABC-123', kind: 'truck' })).toThrow(DomainValidationError);
    const notes = validateVehicle({ plate: 'ABC-123', notes: 'x'.repeat(400) });
    expect(notes.notes).toHaveLength(200);
  });
});

describe('P2 — política de comisión por PH (FR-062)', () => {
  it('resolveFeePayer usa la política de la PH solo si el intento no la especifica', () => {
    expect(resolveFeePayer(undefined, 'community')).toBe('community');
    expect(resolveFeePayer(null, 'resident')).toBe('resident');
    expect(resolveFeePayer('', 'resident')).toBe('resident');
    expect(resolveFeePayer('resident', 'community')).toBe('resident');
    expect(resolveFeePayer('community', 'resident')).toBe('community');
    expect(() => resolveFeePayer('otro', 'resident')).toThrow(DomainValidationError);
  });
});
