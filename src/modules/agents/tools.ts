/**
 * Registro de herramientas del asistente (US5/US6 / T049–T050): esquemas Zod
 * de entrada y especificaciones JSON para el LLM. Las políticas de rol/riesgo
 * viven en `policies.ts`; la ejecución contra Supabase en `src/lib/agents/`.
 */
import { z } from 'zod';
import type { LlmToolSpec } from '@/modules/agents/llm';
import { TOOL_POLICIES } from '@/modules/agents/policies';

const periodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'formato YYYY-MM');
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'formato YYYY-MM-DD');

export const TOOL_INPUT_SCHEMAS = {
  get_my_balance: z.object({ unit_id: z.uuid().optional() }).strict(),
  list_delinquents: z
    .object({
      min_days: z.number().int().min(0).max(3650).optional(),
      limit: z.number().int().min(1).max(50).optional(),
    })
    .strict(),
  get_month_summary: z.object({ month: periodSchema.optional() }).strict(),
  check_amenity_availability: z
    .object({ amenity: z.string().min(1).max(80).optional(), date: dateSchema.optional() })
    .strict(),
  search_regulations: z.object({ query: z.string().min(2).max(500) }).strict(),
  create_payment_link: z
    .object({ unit_id: z.uuid().optional(), amount_cents: z.number().int().positive().optional() })
    .strict(),
  create_ticket: z
    .object({
      category: z.string().min(2).max(40),
      description: z.string().min(5).max(1000),
      media_url: z.string().url().max(500).optional(),
    })
    .strict(),
  create_reservation: z
    .object({
      amenity: z.string().min(1).max(80),
      date: dateSchema,
      start_time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    })
    .strict(),
  draft_expense_from_document: z
    .object({ text: z.string().min(5).max(4000).optional(), media_url: z.string().url().max(500).optional() })
    .strict(),
  confirm_expense: z.object({ draft_id: z.uuid() }).strict(),
  draft_announcement: z.object({ topic: z.string().min(3).max(500), tone: z.string().max(40).optional() }).strict(),
  publish_announcement: z.object({ draft_id: z.uuid() }).strict(),
  handoff_to_human: z.object({ reason: z.string().min(2).max(200), summary: z.string().min(2).max(1000) }).strict(),
} as const;

export type ToolName = keyof typeof TOOL_INPUT_SCHEMAS;
export const TOOL_NAMES = Object.keys(TOOL_INPUT_SCHEMAS) as ToolName[];

export type ValidatedArgs = { ok: true; args: Record<string, unknown> } | { ok: false; error: string };

export function validateToolArgs(name: string, args: unknown): ValidatedArgs {
  const schema = TOOL_INPUT_SCHEMAS[name as ToolName];
  if (!schema) return { ok: false, error: `Herramienta desconocida: ${name}` };
  const parsed = schema.safeParse(args ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue && issue.path.length > 0 ? issue.path.join('.') : 'entrada';
    return { ok: false, error: `Argumentos inválidos para ${name} (${field}): ${issue?.message ?? 'inválido'}` };
  }
  return { ok: true, args: parsed.data as Record<string, unknown> };
}

/** Toda herramienta del registro debe tener política (test de paridad). */
export function toolRegistryParity(): { missingPolicy: string[]; missingSchema: string[] } {
  const schemaNames = new Set(TOOL_NAMES as readonly string[]);
  const policyNames = new Set(Object.keys(TOOL_POLICIES));
  return {
    missingPolicy: [...schemaNames].filter((name) => !policyNames.has(name)),
    missingSchema: [...policyNames].filter((name) => !schemaNames.has(name)),
  };
}

function spec(name: ToolName, description: string, properties: Record<string, unknown>, required: string[] = []): LlmToolSpec {
  return {
    type: 'function',
    function: {
      name,
      description,
      parameters: { type: 'object', properties, required, additionalProperties: false },
    },
  };
}

export const LLM_TOOL_SPECS: LlmToolSpec[] = [
  spec('get_my_balance', 'Saldo, deuda vencida y próximo vencimiento de las unidades del residente.', {
    unit_id: { type: 'string', description: 'Unidad opcional (debe pertenecer al residente)' },
  }),
  spec(
    'list_delinquents',
    'Lista las unidades con mayor mora (solo administración/staff/junta).',
    { min_days: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 50 } },
    [],
  ),
  spec('get_month_summary', 'Resumen del mes con KPIs derivados del libro mayor.', {
    month: { type: 'string', description: 'Período YYYY-MM (por defecto el mes actual)' },
  }),
  spec('check_amenity_availability', 'Consulta disponibilidad de un área común para una fecha.', {
    amenity: { type: 'string' },
    date: { type: 'string', description: 'YYYY-MM-DD' },
  }),
  spec('search_regulations', 'Busca en el reglamento y documentos de la PH y devuelve citas verificables.', {
    query: { type: 'string' },
  }, ['query']),
  spec('create_payment_link', 'Genera un enlace de pago (intención en la pasarela) para una unidad del residente.', {
    unit_id: { type: 'string' },
    amount_cents: { type: 'integer', minimum: 1 },
  }),
  spec('create_ticket', 'Crea un ticket PQRS con número de seguimiento.', {
    category: { type: 'string' },
    description: { type: 'string' },
    media_url: { type: 'string' },
  }, ['category', 'description']),
  spec('create_reservation', 'Crea una reserva de área común según las reglas de la PH.', {
    amenity: { type: 'string' },
    date: { type: 'string' },
    start_time: { type: 'string' },
  }, ['amenity', 'date']),
  spec('draft_expense_from_document', 'Crea un borrador de gasto desde una factura o recibo (no contabiliza).', {
    text: { type: 'string' },
    media_url: { type: 'string' },
  }),
  spec('confirm_expense', 'Confirma un borrador de gasto y lo registra en el libro mayor (requiere aprobación humana).', {
    draft_id: { type: 'string' },
  }, ['draft_id']),
  spec('draft_announcement', 'Redacta un borrador de comunicado (no lo publica).', {
    topic: { type: 'string' },
    tone: { type: 'string' },
  }, ['topic']),
  spec('publish_announcement', 'Publica un comunicado a todos los residentes (requiere aprobación humana).', {
    draft_id: { type: 'string' },
  }, ['draft_id']),
  spec('handoff_to_human', 'Escala la conversación a una persona con un resumen.', {
    reason: { type: 'string' },
    summary: { type: 'string' },
  }, ['reason', 'summary']),
];
