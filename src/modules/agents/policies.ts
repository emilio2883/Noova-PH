/**
 * Policy engine de agentes (US5/US6 / FR-048..FR-051): qué herramienta puede
 * usar cada rol, qué requiere verificación de identidad y qué exige aprobación
 * humana (riesgo money/publish, un solo uso, expira a los 15 minutos).
 */
import { DomainValidationError } from '@/lib/errors';

export type ToolRisk = 'read' | 'write' | 'money' | 'publish';

export const AGENT_ROLES = [
  'org_admin',
  'admin',
  'staff',
  'board_member',
  'owner',
  'tenant',
  'security',
] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

export const STAFF_ROLES: readonly AgentRole[] = ['org_admin', 'admin', 'staff', 'board_member'];
export const APPROVER_ROLES: readonly AgentRole[] = ['org_admin', 'admin'];

export interface ToolPolicy {
  name: string;
  risk: ToolRisk;
  roles: readonly AgentRole[];
  /** Exige identidad verificada (OTP en WhatsApp; sesión en PWA). */
  requiresVerified: boolean;
  description: string;
}

const RESIDENT_AND_STAFF: readonly AgentRole[] = [
  'owner',
  'tenant',
  'org_admin',
  'admin',
  'staff',
  'board_member',
];

export const TOOL_POLICIES: Record<string, ToolPolicy> = {
  get_my_balance: {
    name: 'get_my_balance',
    risk: 'read',
    roles: RESIDENT_AND_STAFF,
    requiresVerified: true,
    description: 'Saldo y próximo vencimiento de las unidades del residente',
  },
  list_delinquents: {
    name: 'list_delinquents',
    risk: 'read',
    roles: STAFF_ROLES,
    requiresVerified: false,
    description: 'Top de unidades morosas con días de atraso y monto',
  },
  get_month_summary: {
    name: 'get_month_summary',
    risk: 'read',
    roles: STAFF_ROLES,
    requiresVerified: false,
    description: 'Resumen del mes derivado del libro mayor (KPIs)',
  },
  check_amenity_availability: {
    name: 'check_amenity_availability',
    risk: 'read',
    roles: ['owner', 'tenant', 'org_admin', 'admin', 'staff'],
    requiresVerified: true,
    description: 'Disponibilidad de un área común para una fecha',
  },
  search_regulations: {
    name: 'search_regulations',
    risk: 'read',
    roles: RESIDENT_AND_STAFF,
    requiresVerified: false,
    description: 'Busca en el reglamento y documentos de la PH con citas',
  },
  create_payment_link: {
    name: 'create_payment_link',
    risk: 'write',
    roles: ['owner', 'tenant', 'org_admin', 'admin', 'staff'],
    requiresVerified: true,
    description: 'Genera un enlace de pago para una unidad',
  },
  create_ticket: {
    name: 'create_ticket',
    risk: 'write',
    roles: ['owner', 'tenant', 'org_admin', 'admin', 'staff'],
    requiresVerified: true,
    description: 'Crea un ticket PQRS con número de seguimiento',
  },
  create_reservation: {
    name: 'create_reservation',
    risk: 'write',
    roles: ['owner', 'tenant', 'org_admin', 'admin', 'staff'],
    requiresVerified: true,
    description: 'Reserva un área común (según reglas de la PH)',
  },
  draft_expense_from_document: {
    name: 'draft_expense_from_document',
    risk: 'write',
    roles: ['org_admin', 'admin', 'staff'],
    requiresVerified: false,
    description: 'Crea un borrador de gasto a partir de una factura (sin contabilizar)',
  },
  confirm_expense: {
    name: 'confirm_expense',
    risk: 'money',
    roles: ['org_admin', 'admin'],
    requiresVerified: false,
    description: 'Confirma un borrador de gasto y lo registra en el libro mayor',
  },
  draft_announcement: {
    name: 'draft_announcement',
    risk: 'write',
    roles: ['org_admin', 'admin', 'staff'],
    requiresVerified: false,
    description: 'Redacta un borrador de comunicado para la PH',
  },
  publish_announcement: {
    name: 'publish_announcement',
    risk: 'publish',
    roles: ['org_admin', 'admin'],
    requiresVerified: false,
    description: 'Publica un comunicado (requiere aprobación humana)',
  },
  handoff_to_human: {
    name: 'handoff_to_human',
    risk: 'write',
    roles: RESIDENT_AND_STAFF,
    requiresVerified: true,
    description: 'Crea un handoff con resumen para que lo atienda una persona',
  },
};

export function toolRisk(name: string): ToolRisk | null {
  return TOOL_POLICIES[name]?.risk ?? null;
}

export function requiresApproval(risk: ToolRisk): boolean {
  return risk === 'money' || risk === 'publish';
}

export interface PolicySubject {
  role: string;
  verified: boolean;
}

export interface PolicyDecision {
  allowed: boolean;
  requiresApproval: boolean;
  reason: string | null;
}

export function evaluateToolPolicy(toolName: string, subject: PolicySubject): PolicyDecision {
  const policy = TOOL_POLICIES[toolName];
  if (!policy) {
    return { allowed: false, requiresApproval: false, reason: `Herramienta no permitida: ${toolName}` };
  }
  if (!policy.roles.includes(subject.role as AgentRole)) {
    return {
      allowed: false,
      requiresApproval: false,
      reason: `Tu rol (${subject.role}) no tiene permiso para esta acción. Pide a un administrador que la ejecute.`,
    };
  }
  if (policy.requiresVerified && !subject.verified) {
    return {
      allowed: false,
      requiresApproval: false,
      reason: 'Necesitas verificar tu identidad antes de continuar.',
    };
  }
  return { allowed: true, requiresApproval: requiresApproval(policy.risk), reason: null };
}

export function canApproveAction(role: string): boolean {
  return APPROVER_ROLES.includes(role as AgentRole);
}

export function canViewAgentLog(role: string): boolean {
  return STAFF_ROLES.includes(role as AgentRole);
}

export const APPROVAL_TTL_MINUTES = 15;

export function approvalExpiresAt(now: Date = new Date(), minutes: number = APPROVAL_TTL_MINUTES): string {
  if (!Number.isInteger(minutes) || minutes <= 0) {
    throw new DomainValidationError('minutes', 'La vigencia de la aprobación debe ser positiva');
  }
  return new Date(now.getTime() + minutes * 60_000).toISOString();
}

export function isApprovalExpired(expiresAt: string, now: Date = new Date()): boolean {
  const expires = Date.parse(expiresAt);
  if (Number.isNaN(expires)) return true;
  return expires <= now.getTime();
}

export interface DecidableAction {
  status: string;
  expiresAt: string;
}

/** Una acción solo se decide una vez y antes de expirar (FR-050). */
export function isActionDecidable(
  action: DecidableAction,
  now: Date = new Date(),
): { ok: boolean; reason: string | null } {
  if (action.status !== 'pending_approval') {
    return { ok: false, reason: 'La acción ya fue decidida' };
  }
  if (isApprovalExpired(action.expiresAt, now)) {
    return { ok: false, reason: 'La aprobación expiró' };
  }
  return { ok: true, reason: null };
}

/** Resumen legible de una acción pendiente para mostrar al humano que aprueba. */
export function buildActionSummary(toolName: string, args: Record<string, unknown>): string {
  switch (toolName) {
    case 'confirm_expense':
      return `Confirmar gasto borrador ${String(args.draft_id ?? '—')} y registrarlo en el libro mayor`;
    case 'publish_announcement':
      return `Publicar comunicado borrador ${String(args.draft_id ?? '—')} a todos los residentes`;
    default:
      return `Ejecutar ${toolName} con ${JSON.stringify(args)}`;
  }
}
