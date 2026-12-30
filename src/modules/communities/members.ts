import { createHash, randomBytes } from 'node:crypto';
import { DomainValidationError } from '@/modules/communities/communities';

export const INVITABLE_ROLES = [
  'admin',
  'staff',
  'board_member',
  'owner',
  'tenant',
  'security',
] as const;
export type InvitableRole = (typeof INVITABLE_ROLES)[number];

/** Roles que exigen MFA (FR-004). */
export const MFA_REQUIRED_ROLES = ['org_admin', 'admin', 'staff', 'board_member'] as const;
/** Roles con permiso de escritura administrativa. */
export const ADMIN_ROLES = ['org_admin', 'admin', 'staff'] as const;
/** Roles que ven toda la PH en modo lectura. */
export const READ_ALL_ROLES = ['org_admin', 'admin', 'staff', 'board_member'] as const;
export const RESIDENT_ROLES = ['owner', 'tenant', 'security'] as const;

export const INVITATION_TTL_DAYS = 7;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isAdminRole(role: string | null | undefined): boolean {
  return !!role && (ADMIN_ROLES as readonly string[]).includes(role);
}

export function canReadWholeCommunity(role: string | null | undefined): boolean {
  return !!role && (READ_ALL_ROLES as readonly string[]).includes(role);
}

export function isResidentRole(role: string | null | undefined): boolean {
  return !!role && (RESIDENT_ROLES as readonly string[]).includes(role);
}

export function requiresMfa(role: string | null | undefined): boolean {
  return !!role && (MFA_REQUIRED_ROLES as readonly string[]).includes(role);
}

/** Normaliza un teléfono a `+<dígitos>` (suficiente para enlaces de WhatsApp). */
export function normalizePhoneE164(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) {
    throw new DomainValidationError('phone', 'El teléfono debe tener entre 7 y 15 dígitos');
  }
  return `+${digits}`;
}

export interface InvitationInput {
  email?: string | null;
  phone?: string | null;
  role: string;
  unitId?: string | null;
}

export interface NormalizedInvitation {
  email: string | null;
  phone: string | null;
  role: InvitableRole;
  unitId: string | null;
}

export function validateInvitationInput(input: InvitationInput): NormalizedInvitation {
  const email = (input.email ?? '').trim().toLowerCase() || null;
  if (email && !EMAIL_RE.test(email)) {
    throw new DomainValidationError('email', 'El correo del invitado no es válido');
  }
  const phone = normalizePhoneE164(input.phone);
  if (!email && !phone) {
    throw new DomainValidationError('email', 'Debes indicar el correo o el teléfono del invitado');
  }

  const role = input.role as InvitableRole;
  if (!INVITABLE_ROLES.includes(role)) {
    throw new DomainValidationError('role', 'Rol no invitable');
  }

  const unitId = (input.unitId ?? '').trim() || null;
  if ((role === 'owner' || role === 'tenant') && !unitId) {
    throw new DomainValidationError('unitId', 'Propietario e inquilino requieren una unidad');
  }

  return { email, phone, role, unitId };
}

/** Token aleatorio de un solo uso (256 bits, base64url de 43 caracteres). */
export function createInvitationToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Solo se persiste el hash SHA-256 del token; el token en claro vive en el enlace. */
export function hashInvitationToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function isInvitationTokenFormat(token: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(token);
}

export function invitationExpiresAt(now: Date = new Date(), ttlDays = INVITATION_TTL_DAYS): string {
  return new Date(now.getTime() + ttlDays * 86_400_000).toISOString();
}

export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) return '•••';
  return `${email.slice(0, 1)}•••${email.slice(at)}`;
}

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits.length <= 4 ? '••••' : `••••${digits.slice(-4)}`;
}

export type InvitationStatus = 'valid' | 'expired' | 'used' | 'invalid';

export function invitationStatus(
  invitation: { expiresAt: string; acceptedAt: string | null } | null,
  now: Date = new Date(),
): InvitationStatus {
  if (!invitation) return 'invalid';
  if (invitation.acceptedAt) return 'used';
  if (new Date(invitation.expiresAt).getTime() <= now.getTime()) return 'expired';
  return 'valid';
}
