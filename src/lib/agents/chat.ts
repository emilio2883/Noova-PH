import type { SupabaseClient } from '@supabase/supabase-js';
import { writeAgentAudit } from '@/lib/agents/audit';
import { createToolExecutor } from '@/lib/agents/tool-executor';
import { getAiAvailability, recordAiUsage } from '@/lib/agents/usage';
import { createLlmClient, type LlmConfig, type LlmMessage } from '@/modules/agents/llm';
import {
  PROMPT_VERSION,
  SAFE_FALLBACK_REPLY,
  buildSystemPrompt,
  runOrchestrator,
  wrapUserMessage,
} from '@/modules/agents/orchestrator';
import { STAFF_ROLES, type AgentRole } from '@/modules/agents/policies';
import { LLM_TOOL_SPECS } from '@/modules/agents/tools';
import { AI_OFF_HOURS_REPLY } from '@/modules/agents/schedule';
import { AI_LIMIT_REPLY, AI_PAUSED_REPLY, creditsForCostMicros } from '@/modules/saas/ai-credits';

export type AgentChannel = 'pwa' | 'admin_web' | 'whatsapp';

export interface ChatInboundInput {
  service: SupabaseClient;
  communityId: string;
  conversationId: string;
  personId: string | null;
  role: string;
  verified: boolean;
  text: string;
  channel: AgentChannel;
  appUrl: string;
  requestId?: string | null;
  llm?: LlmConfig;
  deps?: { now?: () => Date; providerId?: string | null };
}

export interface ChatResult {
  reply: string;
  conversationId: string;
  pendingApprovals: Array<{ actionId: string; summary: string }>;
  handoff: boolean;
  degraded: boolean;
}

async function persistMessage(
  service: SupabaseClient,
  conversationId: string,
  communityId: string,
  role: 'user' | 'assistant' | 'tool' | 'system',
  content: string,
  toolName: string | null = null,
  toolCalls: unknown = null,
): Promise<void> {
  const { error } = await service.from('messages').insert({
    conversation_id: conversationId,
    community_id: communityId,
    role,
    content: content.slice(0, 8000),
    tool_name: toolName,
    tool_calls: toolCalls,
  });
  if (error) throw new Error(`messages: ${error.message}`);
}

/**
 * Procesa un mensaje entrante del asistente (US5/US6, contrato §3):
 * disponibilidad de IA → prompt de sistema versionado → orquestador con
 * herramientas → persistencia de mensajes → medición de uso → auditoría.
 */
export async function handleChatInbound(input: ChatInboundInput): Promise<ChatResult> {
  const { service } = input;
  const llmConfig = input.llm ?? createLlmClient();
  const agentName = STAFF_ROLES.includes(input.role as AgentRole) ? 'admin_copilot' : 'resident_assistant';
  const now = input.deps?.now?.() ?? new Date();
  const text = input.text.trim().slice(0, 2000);

  await persistMessage(service, input.conversationId, input.communityId, 'user', text);

  const usage = await getAiAvailability(service, input.communityId, now);
  if (!usage.availability.available) {
    const reply = usage.availability.offHours
      ? AI_OFF_HOURS_REPLY
      : usage.availability.degraded
        ? AI_LIMIT_REPLY
        : AI_PAUSED_REPLY;
    await persistMessage(service, input.conversationId, input.communityId, 'assistant', reply);
    await writeAgentAudit(service, {
      communityId: input.communityId,
      actorType: 'agent',
      actorId: input.personId ?? 'agent',
      action: 'agent.message_blocked',
      entityType: 'conversation',
      entityId: input.conversationId,
      metadata: { agent: agentName, reason: usage.availability.reason },
      requestId: input.requestId,
    });
    return {
      reply,
      conversationId: input.conversationId,
      pendingApprovals: [],
      handoff: false,
      degraded: usage.availability.degraded,
    };
  }

  const [communityResult, personResult, historyResult] = await Promise.all([
    service.from('communities').select('name, currency').eq('id', input.communityId).maybeSingle(),
    input.personId
      ? service.from('people').select('full_name').eq('id', input.personId).maybeSingle()
      : Promise.resolve({ data: null }),
    service
      .from('messages')
      .select('role, content')
      .eq('conversation_id', input.conversationId)
      .eq('community_id', input.communityId)
      .in('role', ['user', 'assistant'])
      .order('created_at', { ascending: false })
      .limit(12),
  ]);
  const communityRow = communityResult.data as { name?: string; currency?: string } | null;
  const communityName = communityRow?.name ?? 'la comunidad';
  const currency = communityRow?.currency === 'PAB' ? 'PAB' : 'USD';
  const personName = (personResult.data as { full_name?: string } | null)?.full_name ?? null;
  const history = ((historyResult.data ?? []) as Array<{ role: string; content: string | null }>)
    .slice()
    .reverse()
    .map<LlmMessage>((row) => ({
      role: row.role === 'user' ? 'user' : 'assistant',
      content: row.content ?? '',
    }));

  const systemMessage: LlmMessage = {
    role: 'system',
    content: buildSystemPrompt({
      role: input.role,
      verified: input.verified,
      communityName,
      personName,
      extraContext: `canal=${input.channel}`,
    }),
  };
  const userMessage: LlmMessage = { role: 'user', content: wrapUserMessage(text) };

  const execute = createToolExecutor(
    service,
    {
      communityId: input.communityId,
      personId: input.personId,
      role: input.role,
      verified: input.verified,
      conversationId: input.conversationId,
      currency,
      appUrl: input.appUrl,
      requestId: input.requestId ?? null,
      model: llmConfig.model,
      promptVersion: PROMPT_VERSION,
    },
    { now: input.deps?.now, providerId: input.deps?.providerId ?? null },
  );

  try {
    const startedAt = Date.now();
    const result = await runOrchestrator({
      llm: llmConfig.client,
      tools: LLM_TOOL_SPECS,
      messages: [systemMessage, ...history, userMessage],
      execute,
      model: llmConfig.model,
      fallbackModel: llmConfig.fallbackModel,
    });
    const totalLatencyMs = Date.now() - startedAt;

    let totalCostMicros = 0;
    for (const step of result.usage) {
      totalCostMicros += step.costMicros;
      await recordAiUsage(service, {
        communityId: input.communityId,
        conversationId: input.conversationId,
        agent: agentName,
        model: step.model,
        promptVersion: PROMPT_VERSION,
        promptTokens: step.promptTokens,
        completionTokens: step.completionTokens,
        costMicros: step.costMicros,
        creditsCents: creditsForCostMicros(step.costMicros),
        latencyMs: step.latencyMs,
      });
    }

    const handoff = result.toolTrace.some((trace) => trace.name === 'handoff_to_human' && trace.ok);
    await persistMessage(
      service,
      input.conversationId,
      input.communityId,
      'assistant',
      result.reply,
      null,
      result.toolTrace.map((trace) => ({
        name: trace.name,
        ok: trace.ok,
        pendingApproval: Boolean(trace.pendingApproval),
      })),
    );
    await service
      .from('conversations')
      .update({ updated_at: new Date().toISOString() })
      .eq('id', input.conversationId)
      .eq('community_id', input.communityId);
    await writeAgentAudit(service, {
      communityId: input.communityId,
      actorType: 'agent',
      actorId: input.personId ?? 'agent',
      action: 'agent.message_answered',
      entityType: 'conversation',
      entityId: input.conversationId,
      metadata: {
        agent: agentName,
        channel: input.channel,
        model: result.usage[0]?.model ?? llmConfig.model,
        prompt_version: PROMPT_VERSION,
        steps: result.steps,
        tools: result.toolTrace.map((trace) => trace.name),
        pending_approvals: result.pendingApprovals.length,
        handoff,
        cost_micros: totalCostMicros,
        latency_ms: totalLatencyMs,
      },
      requestId: input.requestId,
    });
    return {
      reply: result.reply,
      conversationId: input.conversationId,
      pendingApprovals: result.pendingApprovals,
      handoff,
      degraded: false,
    };
  } catch (error) {
    await persistMessage(service, input.conversationId, input.communityId, 'assistant', SAFE_FALLBACK_REPLY);
    await writeAgentAudit(service, {
      communityId: input.communityId,
      actorType: 'agent',
      actorId: input.personId ?? 'agent',
      action: 'agent.message_failed',
      entityType: 'conversation',
      entityId: input.conversationId,
      metadata: {
        agent: agentName,
        error: error instanceof Error ? error.message.slice(0, 300) : 'error desconocido',
      },
      requestId: input.requestId,
    });
    return {
      reply: SAFE_FALLBACK_REPLY,
      conversationId: input.conversationId,
      pendingApprovals: [],
      handoff: false,
      degraded: true,
    };
  }
}
