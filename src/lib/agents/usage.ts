import type { SupabaseClient } from '@supabase/supabase-js';
import {
  DEFAULT_MONTHLY_CREDIT_CENTS,
  evaluateAiAvailability,
  type AiAvailability,
} from '@/modules/saas/ai-credits';
import { isWithinAgentHours } from '@/modules/agents/schedule';

/**
 * Inicio del mes calendario en America/Panama (UTC-5 fijo, sin horario de
 * verano) expresado en ISO UTC. Se usa para sumar el consumo de `ai_usage`.
 */
export function panamaMonthStartIso(now: Date = new Date()): string {
  const panama = new Date(now.getTime() - 5 * 60 * 60_000);
  const year = panama.getUTCFullYear();
  const month = panama.getUTCMonth();
  // Medianoche del día 1 en Panamá = 05:00 UTC del día 1.
  return new Date(Date.UTC(year, month, 1, 5, 0, 0)).toISOString();
}

export interface RecordAiUsageInput {
  communityId: string;
  conversationId?: string | null;
  agent: string;
  model: string;
  promptVersion?: string | null;
  promptTokens: number;
  completionTokens: number;
  costMicros: number;
  creditsCents: number;
  latencyMs?: number;
}

export async function recordAiUsage(service: SupabaseClient, input: RecordAiUsageInput): Promise<void> {
  const { error } = await service.from('ai_usage').insert({
    community_id: input.communityId,
    conversation_id: input.conversationId ?? null,
    agent: input.agent,
    model: input.model,
    prompt_version: input.promptVersion ?? null,
    prompt_tokens: Math.max(0, Math.round(input.promptTokens)),
    completion_tokens: Math.max(0, Math.round(input.completionTokens)),
    cost_micros: Math.max(0, Math.round(input.costMicros)),
    credits_cents: Math.max(0, Math.round(input.creditsCents)),
    latency_ms: Math.max(0, Math.round(input.latencyMs ?? 0)),
  });
  if (error) throw new Error(`ai_usage: ${error.message}`);
}

export interface AiUsageSummary {
  availability: AiAvailability;
  usedCreditsCents: number;
  monthlyCreditCents: number;
  usedCostMicros: number;
}

/** Consumo del mes en curso + si el asistente está disponible (T055, FR-051). */
export async function getAiAvailability(
  service: SupabaseClient,
  communityId: string,
  now: Date = new Date(),
): Promise<AiUsageSummary> {
  const monthStart = panamaMonthStartIso(now);
  const [settingsResult, usageResult, communityResult] = await Promise.all([
    service
      .from('community_ai_settings')
      .select('paused, monthly_credit_cents, agent_hours_enabled, agent_hours_start, agent_hours_end')
      .eq('community_id', communityId)
      .maybeSingle(),
    service
      .from('ai_usage')
      .select('credits_cents, cost_micros')
      .eq('community_id', communityId)
      .gte('created_at', monthStart),
    service.from('communities').select('timezone').eq('id', communityId).maybeSingle(),
  ]);
  const settingsRow = settingsResult.data as {
    paused?: boolean;
    monthly_credit_cents?: number | string;
    agent_hours_enabled?: boolean;
    agent_hours_start?: number | string;
    agent_hours_end?: number | string;
  } | null;
  const monthlyCreditCents =
    settingsRow?.monthly_credit_cents !== undefined && settingsRow?.monthly_credit_cents !== null
      ? Number(settingsRow.monthly_credit_cents)
      : DEFAULT_MONTHLY_CREDIT_CENTS;
  const paused = Boolean(settingsRow?.paused);
  const rows = (usageResult.data ?? []) as Array<{ credits_cents?: number | string; cost_micros?: number | string }>;
  const usedCreditsCents = rows.reduce((sum, row) => sum + Number(row.credits_cents ?? 0), 0);
  const usedCostMicros = rows.reduce((sum, row) => sum + Number(row.cost_micros ?? 0), 0);
  const availability = evaluateAiAvailability({ paused, monthlyCreditCents }, usedCreditsCents);
  const schedule = {
    enabled: Boolean(settingsRow?.agent_hours_enabled),
    startHour: Number(settingsRow?.agent_hours_start ?? 0),
    endHour: Number(settingsRow?.agent_hours_end ?? 24),
  };
  const timezone = (communityResult.data as { timezone?: string } | null)?.timezone ?? 'America/Panama';
  if (availability.available && !isWithinAgentHours(schedule, now, timezone)) {
    return {
      availability: {
        ...availability,
        available: false,
        degraded: false,
        reason: 'El asistente está fuera de su horario de atención',
        offHours: true,
      },
      usedCreditsCents,
      monthlyCreditCents,
      usedCostMicros,
    };
  }
  return {
    availability,
    usedCreditsCents,
    monthlyCreditCents,
    usedCostMicros,
  };
}
