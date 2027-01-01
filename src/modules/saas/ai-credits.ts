/**
 * Medición de IA (US6 / T055): créditos mensuales por PH, consumo por modelo,
 * límites con aviso al 80 % y pausa/degradación al agotarse. Montos en enteros:
 * el costo se guarda en micro-centavos (`cost_micros`, 1 centavo = 10 000 micros)
 * para no usar float; los créditos se cobran en centavos enteros.
 */
import { DomainValidationError } from '@/lib/errors';

export const DEFAULT_MONTHLY_CREDIT_CENTS = 1_500; // US$ 15.00 de IA por PH/mes (piloto)
export const CREDIT_MARKUP_BPS = 10_000; // 1 crédito = 1 centavo de costo (sin margen)
export const CREDIT_WARN_BPS = 8_000; // aviso al 80 % consumido
export const MICROS_PER_CENT = 10_000;

/** Precio del modelo en micro-centavos por 1 000 000 de tokens. */
export interface ModelPrice {
  promptMicrosPer1M: number;
  completionMicrosPer1M: number;
}

export const MODEL_PRICES: Record<string, ModelPrice> = {
  'deepseek-v4.1-flash-1017': { promptMicrosPer1M: 140_000, completionMicrosPer1M: 560_000 },
  'glm-5.2': { promptMicrosPer1M: 400_000, completionMicrosPer1M: 1_200_000 },
  'qwen3-vl': { promptMicrosPer1M: 300_000, completionMicrosPer1M: 900_000 },
  'mock-llm': { promptMicrosPer1M: 100_000, completionMicrosPer1M: 300_000 },
};

export function modelPrice(model: string): ModelPrice {
  return MODEL_PRICES[model] ?? MODEL_PRICES['deepseek-v4.1-flash-1017']!;
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

/** Costo en micro-centavos (entero) de una llamada al modelo. */
export function computeCostMicros(model: string, promptTokens: number, completionTokens: number): number {
  if (!Number.isSafeInteger(promptTokens) || promptTokens < 0) {
    throw new DomainValidationError('promptTokens', 'Tokens de entrada inválidos');
  }
  if (!Number.isSafeInteger(completionTokens) || completionTokens < 0) {
    throw new DomainValidationError('completionTokens', 'Tokens de salida inválidos');
  }
  if (promptTokens === 0 && completionTokens === 0) return 0;
  const price = modelPrice(model);
  return Math.max(
    1,
    Math.round(
      (promptTokens * price.promptMicrosPer1M + completionTokens * price.completionMicrosPer1M) /
        1_000_000,
    ),
  );
}

/** Créditos (centavos enteros) a cobrar por un costo en micro-centavos. */
export function creditsForCostMicros(costMicros: number, markupBps = CREDIT_MARKUP_BPS): number {
  if (!Number.isSafeInteger(costMicros) || costMicros < 0) {
    throw new DomainValidationError('costMicros', 'Costo inválido');
  }
  if (costMicros === 0) return 0;
  if (!Number.isInteger(markupBps) || markupBps < 10_000) {
    throw new DomainValidationError('markupBps', 'El margen de créditos debe ser al menos 10000 bps');
  }
  const cents = Math.ceil((costMicros * markupBps) / (MICROS_PER_CENT * 10_000));
  return Math.max(1, cents);
}

export function sumCredits(entries: readonly number[]): number {
  return entries.reduce((total, value) => total + value, 0);
}

export type CreditState = 'ok' | 'warn' | 'exhausted';

export interface CreditEvaluation {
  state: CreditState;
  remainingCents: number;
  usedBps: number;
}

export function evaluateCreditState(monthlyCreditCents: number, usedCreditCents: number): CreditEvaluation {
  if (!Number.isInteger(monthlyCreditCents) || monthlyCreditCents < 0) {
    throw new DomainValidationError('monthlyCreditCents', 'Crédito mensual inválido');
  }
  if (!Number.isInteger(usedCreditCents) || usedCreditCents < 0) {
    throw new DomainValidationError('usedCreditCents', 'Consumo inválido');
  }
  const remainingCents = Math.max(0, monthlyCreditCents - usedCreditCents);
  if (monthlyCreditCents === 0) {
    return { state: 'exhausted', remainingCents: 0, usedBps: 10_000 };
  }
  const usedBps = Math.min(10_000, Math.round((usedCreditCents * 10_000) / monthlyCreditCents));
  const state: CreditState =
    usedCreditCents >= monthlyCreditCents ? 'exhausted' : usedBps >= CREDIT_WARN_BPS ? 'warn' : 'ok';
  return { state, remainingCents, usedBps };
}

export interface AiSettingsLite {
  paused: boolean;
  monthlyCreditCents: number;
}

export interface AiAvailability {
  available: boolean;
  degraded: boolean;
  reason: string | null;
  evaluation: CreditEvaluation;
  /** FR-049: fuera del horario de atención configurado por la PH. */
  offHours?: boolean;
}

/** Decide si el asistente puede responder (pausa manual o créditos agotados). */
export function evaluateAiAvailability(
  settings: AiSettingsLite,
  usedCreditCents: number,
): AiAvailability {
  const evaluation = evaluateCreditState(settings.monthlyCreditCents, usedCreditCents);
  if (settings.paused) {
    return {
      available: false,
      degraded: false,
      reason: 'El asistente de IA está pausado para esta comunidad',
      evaluation,
    };
  }
  if (evaluation.state === 'exhausted') {
    return {
      available: false,
      degraded: true,
      reason: 'Se alcanzó el límite mensual de IA de la comunidad',
      evaluation,
    };
  }
  return { available: true, degraded: false, reason: null, evaluation };
}

export const AI_PAUSED_REPLY =
  'El asistente de IA está pausado temporalmente para esta comunidad. Un asesor humano te atenderá por los canales habituales.';
export const AI_LIMIT_REPLY =
  'Esta comunidad alcanzó su límite mensual de créditos de IA. Puedes seguir usando el portal o pedir a la administración que amplíe el plan.';
