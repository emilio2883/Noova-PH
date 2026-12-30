import { describe, expect, it } from 'vitest';
import { DomainValidationError } from '@/modules/communities/communities';
import {
  INVITATION_TTL_DAYS,
  canReadWholeCommunity,
  createInvitationToken,
  hashInvitationToken,
  invitationExpiresAt,
  invitationStatus,
  isAdminRole,
  isInvitationTokenFormat,
  isResidentRole,
  maskEmail,
  maskPhone,
  normalizePhoneE164,
  requiresMfa,
  validateInvitationInput,
} from '@/modules/communities/members';

describe('members — roles', () => {
  it('clasifica roles administrativos, de lectura y residentes', () => {
    expect(isAdminRole('org_admin')).toBe(true);
    expect(isAdminRole('admin')).toBe(true);
    expect(isAdminRole('staff')).toBe(true);
    expect(isAdminRole('board_member')).toBe(false);
    expect(isAdminRole('owner')).toBe(false);
    expect(isAdminRole(null)).toBe(false);

    expect(canReadWholeCommunity('board_member')).toBe(true);
    expect(canReadWholeCommunity('owner')).toBe(false);

    expect(isResidentRole('owner')).toBe(true);
    expect(isResidentRole('tenant')).toBe(true);
    expect(isResidentRole('security')).toBe(true);
    expect(isResidentRole('admin')).toBe(false);
  });

  it('exige MFA solo a los roles con acceso administrativo', () => {
    expect(requiresMfa('org_admin')).toBe(true);
    expect(requiresMfa('admin')).toBe(true);
    expect(requiresMfa('staff')).toBe(true);
    expect(requiresMfa('board_member')).toBe(true);
    expect(requiresMfa('owner')).toBe(false);
    expect(requiresMfa(undefined)).toBe(false);
  });
});

describe('members — teléfonos e invitaciones', () => {
  it('normaliza teléfonos a E.164', () => {
    expect(normalizePhoneE164('6000-1234')).toBe('+60001234');
    expect(normalizePhoneE164('+507 6000 1234')).toBe('+50760001234');
    expect(normalizePhoneE164('(507) 6000-1234')).toBe('+50760001234');
    expect(normalizePhoneE164('')).toBeNull();
    expect(normalizePhoneE164(null)).toBeNull();
    expect(() => normalizePhoneE164('123')).toThrow(DomainValidationError);
    expect(() => normalizePhoneE164('1'.repeat(16))).toThrow(DomainValidationError);
  });

  it('valida la invitación según rol y unidad', () => {
    expect(
      validateInvitationInput({ email: ' Luis@Demo.noova.PH ', role: 'owner', unitId: ' u1 ' }),
    ).toEqual({ email: 'luis@demo.noova.ph', phone: null, role: 'owner', unitId: 'u1' });

    expect(
      validateInvitationInput({ phone: '+507 6000-1234', role: 'tenant', unitId: 'u1' }),
    ).toMatchObject({ email: null, phone: '+50760001234', role: 'tenant', unitId: 'u1' });

    expect(validateInvitationInput({ email: 'a@b.co', role: 'board_member' })).toMatchObject({
      role: 'board_member',
      unitId: null,
    });
    expect(validateInvitationInput({ email: 'a@b.co', role: 'security' })).toMatchObject({
      role: 'security',
    });
  });

  it('rechaza invitaciones inválidas', () => {
    expect(() => validateInvitationInput({ role: 'owner', unitId: 'u1' })).toThrow(/correo o el teléfono/);
    expect(() =>
      validateInvitationInput({ email: 'no-es-correo', role: 'owner', unitId: 'u1' }),
    ).toThrow(/correo/i);
    expect(() =>
      validateInvitationInput({ email: 'a@b.co', role: 'superadmin' }),
    ).toThrow(/Rol no invitable/);
    expect(() => validateInvitationInput({ email: 'a@b.co', role: 'owner' })).toThrow(/unidad/);
    expect(() => validateInvitationInput({ email: 'a@b.co', role: 'tenant', unitId: '' })).toThrow(
      /unidad/,
    );
  });

  it('genera tokens de un solo uso y guarda solo el hash', () => {
    const token = createInvitationToken();
    expect(isInvitationTokenFormat(token)).toBe(true);
    expect(token).toHaveLength(43);
    expect(createInvitationToken()).not.toBe(token);

    const hash = hashInvitationToken(token);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hashInvitationToken(token)).toBe(hash);
    expect(hashInvitationToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );

    expect(isInvitationTokenFormat('corto')).toBe(false);
    expect(isInvitationTokenFormat(`${'a'.repeat(42)}+`)).toBe(false);
  });

  it('calcula la expiración a 7 días', () => {
    const now = new Date('2026-12-30T12:00:00.000Z');
    const expires = invitationExpiresAt(now);
    expect(new Date(expires).getTime() - now.getTime()).toBe(INVITATION_TTL_DAYS * 86_400_000);
    expect(invitationExpiresAt(now, 1)).toBe('2026-12-31T12:00:00.000Z');
  });

  it('clasifica el estado de una invitación', () => {
    const now = new Date('2026-12-30T12:00:00.000Z');
    const future = '2026-12-31T12:00:00.000Z';
    const past = '2026-12-29T12:00:00.000Z';
    expect(invitationStatus(null, now)).toBe('invalid');
    expect(invitationStatus({ expiresAt: future, acceptedAt: null }, now)).toBe('valid');
    expect(invitationStatus({ expiresAt: future, acceptedAt: now.toISOString() }, now)).toBe('used');
    expect(invitationStatus({ expiresAt: past, acceptedAt: null }, now)).toBe('expired');
  });

  it('enmascara correos y teléfonos para la vista previa', () => {
    expect(maskEmail('luis@demo.noova.ph')).toBe('l•••@demo.noova.ph');
    expect(maskEmail('invalido')).toBe('•••');
    expect(maskPhone('+50760001234')).toBe('••••1234');
    expect(maskPhone('12')).toBe('••••');
  });
});
