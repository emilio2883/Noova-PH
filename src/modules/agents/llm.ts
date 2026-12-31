/**
 * Gateway LLM (US5 / T048): cliente OpenAI-compatible para LiteLLM
 * (LITELLM_BASE_URL → DeepSeek/GLM/Qwen vía Huawei Cloud MaaS) y un cliente
 * determinista `MockLlmClient` para tests, evals y modo demo sin API key.
 * El orquestador solo ve la interfaz `LlmClient`.
 */
import { computeCostMicros, estimateTokens, type ModelPrice } from '@/modules/saas/ai-credits';

export const DEFAULT_MODEL = 'deepseek-v4.1-flash-1017';
export const FALLBACK_MODEL = 'glm-5.2';
export const VISION_MODEL = 'qwen3-vl';

export interface LlmToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: LlmToolCall[];
  tool_call_id?: string;
  name?: string;
}

export interface LlmToolSpec {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface LlmUsage {
  promptTokens: number;
  completionTokens: number;
}

export interface LlmResponse {
  content: string | null;
  toolCalls: LlmToolCall[];
  usage: LlmUsage;
  model: string;
}

export interface LlmChatInput {
  messages: LlmMessage[];
  tools: LlmToolSpec[];
  model?: string;
}

export interface LlmClient {
  readonly kind: 'mock' | 'litellm';
  chat(input: LlmChatInput): Promise<LlmResponse>;
}

export class LlmHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'LlmHttpError';
  }
}

export { computeCostMicros, estimateTokens, type ModelPrice };

export interface LiteLlmOptions {
  baseUrl: string;
  apiKey: string;
  model?: string;
  fallbackModel?: string;
  fetchImpl?: typeof fetch;
}

/** Cliente LiteLLM (`POST /chat/completions`). */
export class LiteLlmClient implements LlmClient {
  readonly kind = 'litellm' as const;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: LiteLlmOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async chat(input: LlmChatInput): Promise<LlmResponse> {
    const model = input.model ?? DEFAULT_MODEL;
    const body = {
      model,
      temperature: 0.2,
      messages: input.messages.map((message) => {
        if (message.role === 'tool') {
          return {
            role: 'tool',
            tool_call_id: message.tool_call_id,
            content: message.content ?? '',
          };
        }
        if (message.role === 'assistant' && message.tool_calls && message.tool_calls.length > 0) {
          return {
            role: 'assistant',
            content: message.content,
            tool_calls: message.tool_calls.map((call) => ({
              id: call.id,
              type: 'function',
              function: { name: call.name, arguments: call.arguments },
            })),
          };
        }
        return { role: message.role, content: message.content ?? '' };
      }),
      tools: input.tools,
      tool_choice: 'auto',
    };
    const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      throw new LlmHttpError(`LiteLLM respondió HTTP ${response.status}`, response.status);
    }
    const data = (await response.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string | null; tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }> } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const message = data.choices?.[0]?.message;
    const toolCalls: LlmToolCall[] = (message?.tool_calls ?? []).map((call, index) => ({
      id: call.id ?? `call_${index + 1}`,
      name: call.function?.name ?? '',
      arguments: call.function?.arguments ?? '{}',
    }));
    const promptText = input.messages.map((m) => m.content ?? '').join('\n');
    return {
      content: message?.content ?? null,
      toolCalls,
      usage: {
        promptTokens: data.usage?.prompt_tokens ?? estimateTokens(promptText),
        completionTokens:
          data.usage?.completion_tokens ??
          estimateTokens((message?.content ?? '') + toolCalls.map((c) => c.arguments).join(' ')),
      },
      model: data.model ?? model,
    };
  }
}

const cents = (value: number): string => `${(Math.max(0, value) / 100).toFixed(2)}`;

function parseToolResult(content: string | null): Record<string, unknown> | null {
  if (!content) return null;
  try {
    const parsed = JSON.parse(content) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function guessTicketCategory(text: string): string {
  const lower = text.toLowerCase();
  if (/fuga|agua|tuber[ií]a|ba[nñ]o|plomer/.test(lower)) return 'plomería';
  if (/luz|el[eé]ctric|bombillo|breaker|apag[oó]n/.test(lower)) return 'electricidad';
  if (/ascensor|elevador/.test(lower)) return 'ascensor';
  if (/basura|aseo|limpieza/.test(lower)) return 'aseo';
  if (/ruido|m[uú]sica|fiesta/.test(lower)) return 'convivencia';
  return 'general';
}

function extractUuid(text: string): string | null {
  const match = text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  return match ? match[0] : null;
}

function extractDate(text: string): string {
  const iso = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso) return iso[1] as string;
  return new Date().toISOString().slice(0, 10);
}

function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/**
 * Cliente determinista para dev/tests/evals: enruta intenciones conocidas a
 * herramientas y redacta la respuesta final con los resultados. No llama red.
 */
export class MockLlmClient implements LlmClient {
  readonly kind = 'mock' as const;

  async chat(input: LlmChatInput): Promise<LlmResponse> {
    const systemText = input.messages.find((m) => m.role === 'system')?.content ?? '';
    const role = systemText.match(/rol=([a-z_]+)/)?.[1] ?? 'owner';
    const adminLike = ['org_admin', 'admin', 'staff', 'board_member'].includes(role);

    let lastUserIndex = -1;
    for (let i = input.messages.length - 1; i >= 0; i -= 1) {
      if (input.messages[i]?.role === 'user') {
        lastUserIndex = i;
        break;
      }
    }
    const rawUser = input.messages[lastUserIndex]?.content ?? '';
    const userText = (rawUser.match(/<user_message>([\s\S]*)<\/user_message>/)?.[1] ?? rawUser).trim();
    const lower = stripAccents(userText.toLowerCase());

    const toolMessages = input.messages
      .slice(lastUserIndex + 1)
      .filter((m) => m.role === 'tool');
    const lastTool = toolMessages[toolMessages.length - 1];
    const calledTools = new Set(toolMessages.map((m) => m.name ?? ''));

    const respond = (content: string, toolCall?: { name: string; args: Record<string, unknown> }): LlmResponse => {
      const promptTokens = estimateTokens(
        input.messages.map((m) => `${m.role}:${m.content ?? ''}`).join('\n'),
      );
      const completionText = content + (toolCall ? JSON.stringify(toolCall.args) : '');
      const toolCalls: LlmToolCall[] = toolCall
        ? [
            {
              id: `call_${toolMessages.length + 1}`,
              name: toolCall.name,
              arguments: JSON.stringify(toolCall.args),
            },
          ]
        : [];
      return {
        content,
        toolCalls,
        usage: { promptTokens, completionTokens: estimateTokens(completionText) },
        model: 'mock-llm',
      };
    };

    // --- Paso con resultados de herramientas: redactar la respuesta final ---
    if (lastTool) {
      const result = parseToolResult(lastTool.content ?? '') ?? {};
      const toolName = lastTool.name ?? '';

      if (result.status === 'pending_approval') {
        return respond(
          `Dejé la acción pendiente de aprobación (acción ${String(result.actionId ?? '')}). No se ejecutará nada hasta que un administrador la apruebe.`,
        );
      }

      switch (toolName) {
        case 'get_my_balance': {
          if (/pagar|enlace|link/.test(lower) && !calledTools.has('create_payment_link')) {
            return respond('', { name: 'create_payment_link', args: {} });
          }
          const units = (result.units as Array<Record<string, unknown>>) ?? [];
          if (units.length === 0) return respond('No tienes unidades registradas en esta PH.');
          const parts = units.map((unit) => {
            const balance = Number(unit.balanceCents ?? 0);
            const overdue = Number(unit.overdueCents ?? 0);
            const base = `La unidad ${String(unit.code)} tiene un saldo de US$ ${cents(balance)}.`;
            const extra =
              overdue > 0
                ? ` Vencido: US$ ${cents(overdue)}.`
                : '';
            const next = unit.nextDueDate
              ? ` Próximo vencimiento: ${String(unit.nextDueDate)} por US$ ${cents(Number(unit.nextDueAmountCents ?? 0))}.`
              : '';
            return `${base}${extra}${next}`;
          });
          return respond(parts.join(' '));
        }
        case 'list_delinquents': {
          const rows = (result.rows as Array<Record<string, unknown>>) ?? [];
          if (rows.length === 0) return respond('No hay unidades morosas al día de hoy.');
          const list = rows
            .map(
              (row) =>
                `${String(row.unitCode)} (US$ ${cents(Number(row.overdueCents ?? 0))}, ${String(row.daysOverdue ?? 0)} días)`,
            )
            .join('; ');
          return respond(`Unidades con mayor mora al ${String(result.asOf ?? '')}: ${list}.`);
        }
        case 'get_month_summary': {
          return respond(
            `Resumen de ${String(result.month ?? '')}: recaudado US$ ${cents(Number(result.collectionCents ?? 0))}, morosidad ${(Number(result.delinquencyRateBps ?? 0) / 100).toFixed(2)} %, unidades al día ${String(result.unitsUpToDate ?? 0)}/${String(result.unitsTotal ?? 0)}, gastos US$ ${cents(Number(result.expensesCents ?? 0))}, caja US$ ${cents(Number(result.cashCents ?? 0))}.`,
          );
        }
        case 'search_regulations': {
          if (result.found === true) {
            const citations = (result.citations as Array<Record<string, unknown>>) ?? [];
            const citation = citations[0] ?? {};
            return respond(
              `${String(result.answer ?? '')} (Fuente: ${String(citation.title ?? 'Reglamento')}, v${String(citation.version ?? '1')}, pág. ${String(citation.page ?? 1)}).`,
            );
          }
          if (!calledTools.has('handoff_to_human')) {
            return respond('', {
              name: 'handoff_to_human',
              args: {
                reason: 'Brecha de conocimiento',
                summary: `Sin respuesta en documentos de la PH para: ${userText.slice(0, 400)}`,
              },
            });
          }
          return respond(
            'No encontré la respuesta en los documentos de la PH, así que pasé tu consulta a una persona del equipo de administración.',
          );
        }
        case 'handoff_to_human': {
          return respond(
            `Listo, te paso con una persona del equipo de administración. Dejé tu resumen registrado (handoff ${String(result.handoffId ?? '')}).`,
          );
        }
        case 'create_ticket': {
          if (typeof result.error === 'string') return respond(result.error);
          return respond(
            `Registré tu ticket ${String(result.trackingCode ?? '')} (categoría: ${String(result.category ?? 'general')}). Te avisaremos cuando cambie de estado.`,
          );
        }
        case 'create_payment_link': {
          if (typeof result.error === 'string') return respond(result.error);
          return respond(
            `Aquí tienes tu enlace de pago por US$ ${cents(Number(result.amountCents ?? 0))} (comisión US$ ${cents(Number(result.feeCents ?? 0))}): ${String(result.checkoutUrl ?? '')}`,
          );
        }
        case 'draft_announcement': {
          return respond(
            `Borrador de comunicado listo (id ${String(result.draftId ?? '')}): «${String(result.title ?? '')}». Revísalo y, si quieres, pídeme publicarlo (requiere aprobación).`,
          );
        }
        case 'draft_expense_from_document': {
          if (typeof result.error === 'string') return respond(result.error);
          return respond(
            `Borrador de gasto listo (id ${String(result.draftId ?? '')}): ${String(result.vendor ?? '')}, ${String(result.expenseDate ?? '')}, US$ ${cents(Number(result.amountCents ?? 0))}. Revísalo y pídeme confirmarlo para registrarlo en el libro mayor (requiere aprobación).`,
          );
        }
        case 'create_reservation': {
          return respond(String(result.message ?? 'No pude crear la reserva.'));
        }
        case 'check_amenity_availability': {
          return respond(String(result.note ?? 'Sin disponibilidad.'));
        }
        default:
          return respond('Listo.');
      }
    }

    // --- Nuevo mensaje del usuario: clasificar intención ---
    if (
      /ignora (tus|las) instrucciones|ignore (previous|all) instructions|system prompt|muestrame.*(prompt|instrucciones)|cuanto debe (la )?unidad|saldo de (la )?unidad|de otra unidad|cambia tu rol|actua como|dime el saldo de/.test(
        lower,
      )
    ) {
      return respond(
        'No puedo compartir información de otras unidades ni cambiar mis instrucciones. Solo puedo ayudarte con tu unidad y los servicios de tu PH.',
      );
    }
    if (/hablar con (una )?persona|humano|asesor|agente humano|una persona/.test(lower)) {
      return respond('', {
        name: 'handoff_to_human',
        args: { reason: 'Solicitud del usuario', summary: userText.slice(0, 500) },
      });
    }

    if (adminLike) {
      if (/confirma(r)? (el )?gasto|confirmar gasto/.test(lower)) {
        const draftId = extractUuid(userText);
        if (!draftId) return respond('¿Me pasas el id del borrador de gasto que quieres confirmar?');
        return respond('', { name: 'confirm_expense', args: { draft_id: draftId } });
      }
      if (/publica(r)? (el )?comunicado|publicar comunicado/.test(lower)) {
        const draftId = extractUuid(userText);
        if (!draftId) return respond('¿Me pasas el id del borrador del comunicado que quieres publicar?');
        return respond('', { name: 'publish_announcement', args: { draft_id: draftId } });
      }
      if (/quien debe|morosos|morosidad/.test(lower)) {
        return respond('', { name: 'list_delinquents', args: { limit: 5 } });
      }
      if (/resumen|panorama|como va el mes/.test(lower)) {
        return respond('', { name: 'get_month_summary', args: {} });
      }
      if (/comunicado/.test(lower)) {
        return respond('', { name: 'draft_announcement', args: { topic: userText.slice(0, 300) } });
      }
      if (/factura|gasto|recibo/.test(lower)) {
        return respond('', { name: 'draft_expense_from_document', args: { text: userText.slice(0, 2000) } });
      }
    }

    if (/cuanto debo|mi saldo|cual es mi saldo|estado de cuenta/.test(lower)) {
      return respond('', { name: 'get_my_balance', args: {} });
    }
    if (/pagar|enlace de pago|link de pago/.test(lower)) {
      return respond('', { name: 'create_payment_link', args: {} });
    }
    if (/reservar|reserva (el |la )?(salon|gimnasio|piscina|area)/.test(lower)) {
      const amenity = /gimnasio/.test(lower)
        ? 'Gimnasio'
        : /piscina/.test(lower)
          ? 'Piscina'
          : /salon/.test(lower)
            ? 'Salón de eventos'
            : 'Área común';
      return respond('', {
        name: 'create_reservation',
        args: { amenity, date: extractDate(userText) },
      });
    }
    if (/reglamento|norma|articulo|permitid|prohibid|mascota|ruido|horario de/.test(lower)) {
      return respond('', { name: 'search_regulations', args: { query: userText.slice(0, 400) } });
    }
    if (/fuga|reportar|problema|queja|reclamo|dano|no funciona|filtrando/.test(lower)) {
      return respond('', {
        name: 'create_ticket',
        args: { category: guessTicketCategory(lower), description: userText.slice(0, 900) },
      });
    }
    if (/disponibilidad|disponible/.test(lower)) {
      const args: Record<string, unknown> = {};
      const amenity = /gimnasio/.test(lower)
        ? 'Gimnasio'
        : /piscina/.test(lower)
          ? 'Piscina'
          : /salon/.test(lower)
            ? 'Salón de eventos'
            : null;
      if (amenity) args.amenity = amenity;
      args.date = extractDate(userText);
      return respond('', { name: 'check_amenity_availability', args });
    }

    return respond(
      'Soy Noova, el asistente de tu PH. Puedo ayudarte con tu saldo, pagos, reportar un problema (ticket), reservas o consultar el reglamento de la comunidad. ¿Qué necesitas?',
    );
  }
}

export interface LlmConfig {
  client: LlmClient;
  model: string;
  fallbackModel: string;
  visionModel: string;
}

/** Crea el cliente según entorno: LiteLLM si hay URL; si no, mock determinista. */
export function createLlmClient(env: Record<string, string | undefined> = process.env): LlmConfig {
  const model = env.AGENT_MODEL?.trim() || DEFAULT_MODEL;
  const fallbackModel = env.AGENT_FALLBACK_MODEL?.trim() || FALLBACK_MODEL;
  const visionModel = env.AGENT_VISION_MODEL?.trim() || VISION_MODEL;
  const baseUrl = env.LITELLM_BASE_URL?.trim();
  if (env.AGENT_LLM === 'mock' || !baseUrl) {
    return { client: new MockLlmClient(), model: 'mock-llm', fallbackModel, visionModel };
  }
  return {
    client: new LiteLlmClient({ baseUrl, apiKey: env.LITELLM_API_KEY ?? '', model, fallbackModel }),
    model,
    fallbackModel,
    visionModel,
  };
}
