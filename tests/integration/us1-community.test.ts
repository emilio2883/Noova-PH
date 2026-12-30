import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createInvitationToken,
  hashInvitationToken,
  invitationExpiresAt,
} from '@/modules/communities/members';

/**
 * Integración US1 contra Supabase local: alta de PH, importación atómica de CSV,
 * invitaciones (preview/aceptación) y bloqueo entre comunidades.
 */

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey =
  process.env.SUPABASE_ANON_KEY ??
  process.env.SUPABASE_PUBLISHABLE_KEY ??
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY;

const enabled = process.env.RUN_INTEGRATION === '1' && Boolean(url && anonKey && serviceKey);
const describeIf = enabled ? describe : describe.skip;

const PASSWORD = 'NoovaPH-us1-2026!';
const suffix = Date.now().toString(36);

const emails = {
  admin: `us1-admin-${suffix}@test.noova.local`,
  invitee: `us1-owner-${suffix}@test.noova.local`,
  invitedOther: `us1-other-${suffix}@test.noova.local`,
  outsider: `us1-outsider-${suffix}@test.noova.local`,
};

describeIf('US1 — comunidad, importación e invitaciones (Supabase local)', () => {
  let admin: SupabaseClient;
  let anon: SupabaseClient;
  let adminClient: SupabaseClient;
  let inviteeClient: SupabaseClient;
  let adminUserId = '';
  let adminPersonId = '';
  let communityId = '';
  let unitA101 = '';

  async function createUser(email: string): Promise<string> {
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: 'Invitado US1' },
    });
    if (error || !data.user) throw new Error(`No se pudo crear ${email}: ${error?.message}`);
    return data.user.id;
  }

  async function signIn(email: string): Promise<SupabaseClient> {
    const client = createClient(url as string, anonKey as string, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error } = await client.auth.signInWithPassword({ email, password: PASSWORD });
    if (error) throw new Error(`Login falló para ${email}: ${error.message}`);
    return client;
  }

  beforeAll(async () => {
    admin = createClient(url as string, serviceKey as string, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    anon = createClient(url as string, anonKey as string, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    adminUserId = await createUser(emails.admin);
    await createUser(emails.invitee);
    await createUser(emails.invitedOther);
    await createUser(emails.outsider);

    adminClient = await signIn(emails.admin);
    inviteeClient = await signIn(emails.invitee);
  });

  it('crea la PH con configuración validada (Ley 284) y membresía org_admin', async () => {
    const invalid = await adminClient.rpc('create_community_for_current_user', {
      p_name: 'PH Inválida',
      p_late_fee_bps: 2_500,
    });
    expect(invalid.error).not.toBeNull();

    const created = await adminClient.rpc('create_community_for_current_user', {
      p_name: `PH US1 ${suffix}`,
      p_contact_name: 'Admin US1',
      p_province: 'Panamá',
      p_currency: 'USD',
      p_due_day: 10,
      p_late_fee_bps: 1_500,
      p_reserve_rate_bps: 150,
    });
    expect(created.error).toBeNull();
    communityId = created.data as string;
    expect(communityId).toBeTruthy();

    const community = await adminClient
      .from('communities')
      .select('name, province, currency, due_day, late_fee_bps, reserve_rate_bps, status')
      .eq('id', communityId)
      .single();
    expect(community.error).toBeNull();
    expect(community.data).toMatchObject({
      name: `PH US1 ${suffix}`,
      province: 'Panamá',
      currency: 'USD',
      due_day: 10,
      late_fee_bps: 1_500,
      reserve_rate_bps: 150,
      status: 'trial',
    });

    const person = await adminClient
      .from('people')
      .select('id')
      .eq('auth_user_id', adminUserId)
      .single();
    expect(person.error).toBeNull();
    adminPersonId = (person.data as { id: string }).id;

    const membership = await adminClient
      .from('memberships')
      .select('role, status')
      .eq('community_id', communityId)
      .eq('person_id', adminPersonId)
      .single();
    expect(membership.data).toMatchObject({ role: 'org_admin', status: 'active' });

    // La base rechaza mora > 20 % aunque se intente saltar la validación de la app.
    const overLimit = await adminClient
      .from('communities')
      .update({ late_fee_bps: 2_500 })
      .eq('id', communityId);
    expect(overLimit.error).not.toBeNull();
  });

  it('importa 4 unidades con propietario en una transacción atómica y valida la suma', async () => {
    const rows = [
      { tower: 'Torre A', code: 'A-101', area_m2: 95.5, coefficient_bps: 3_000, owner_name: 'Luis Pérez', owner_email: emails.invitee, owner_phone: '+50760001234' },
      { tower: 'Torre A', code: 'A-102', area_m2: 90, coefficient_bps: 2_000, owner_name: null, owner_email: null, owner_phone: null },
      { tower: 'Torre B', code: 'B-101', area_m2: 85, coefficient_bps: 4_000, owner_name: 'Ana Ríos', owner_email: `ana-${suffix}@test.noova.local`, owner_phone: null },
      { tower: 'Torre B', code: 'B-102', area_m2: 80, coefficient_bps: 1_000, owner_name: null, owner_email: null, owner_phone: null },
    ];

    const imported = await adminClient.rpc('import_community_rows', {
      p_community_id: communityId,
      p_rows: rows,
      p_tolerance_bps: 0,
    });
    expect(imported.error).toBeNull();
    expect(imported.data).toMatchObject({
      towers_created: 2,
      units_created: 4,
      people_created: 2,
      owners_linked: 2,
      coefficient_sum_bps: 10_000,
    });

    const units = await adminClient
      .from('units')
      .select('id, code, coefficient_bps, towers(name)')
      .eq('community_id', communityId)
      .order('code');
    expect(units.data).toHaveLength(4);
    const row = (units.data ?? []) as unknown as Array<{
      id: string;
      code: string;
      coefficient_bps: number;
      towers: { name: string } | null;
    }>;
    expect(row.map((unit) => unit.code)).toEqual(['A-101', 'A-102', 'B-101', 'B-102']);
    expect(row[0]?.towers?.name).toBe('Torre A');
    unitA101 = row[0]?.id ?? '';

    // Propietario importado: persona + membresía owner + relación con la unidad.
    const owner = await admin
      .from('people')
      .select('id, full_name')
      .eq('email', emails.invitee)
      .single();
    expect(owner.data).toMatchObject({ full_name: 'Luis Pérez' });
    const relations = await admin
      .from('unit_relations')
      .select('unit_id, kind')
      .eq('community_id', communityId)
      .eq('person_id', (owner.data as { id: string }).id);
    expect(relations.data).toEqual([{ unit_id: unitA101, kind: 'owner' }]);

    // Una segunda importación que exceda 100 % falla completa (atómica).
    const overflow = await adminClient.rpc('import_community_rows', {
      p_community_id: communityId,
      p_rows: [
        { tower: 'Torre C', code: 'C-101', area_m2: null, coefficient_bps: 100, owner_name: null, owner_email: null, owner_phone: null },
      ],
      p_tolerance_bps: 0,
    });
    expect(overflow.error).not.toBeNull();
    const towersAfter = await admin
      .from('towers')
      .select('id', { count: 'exact', head: true })
      .eq('community_id', communityId);
    expect(towersAfter.count).toBe(2);

    // Duplicados dentro del archivo y unidades existentes.
    const duplicated = await adminClient.rpc('import_community_rows', {
      p_community_id: communityId,
      p_rows: [
        { tower: 'Torre A', code: 'A-999', area_m2: null, coefficient_bps: 0, owner_name: null, owner_email: null, owner_phone: null },
        { tower: 'Torre A', code: 'a-999', area_m2: null, coefficient_bps: 0, owner_name: null, owner_email: null, owner_phone: null },
      ],
    });
    expect(duplicated.error?.message).toMatch(/duplicada/i);

    const existing = await adminClient.rpc('import_community_rows', {
      p_community_id: communityId,
      p_rows: [
        { tower: 'Torre A', code: 'A-101', area_m2: null, coefficient_bps: 0, owner_name: null, owner_email: null, owner_phone: null },
      ],
    });
    expect(existing.error?.message).toMatch(/ya existe/i);

    // Un usuario sin membresía no puede importar en esta PH.
    const outsiderClient = await signIn(emails.outsider);
    const forbidden = await outsiderClient.rpc('import_community_rows', {
      p_community_id: communityId,
      p_rows: rows,
    });
    expect(forbidden.error?.message).toMatch(/FORBIDDEN/i);
  });

  it('gestiona invitaciones: preview público, aceptación con términos y vínculo a unidad', async () => {
    const token = createInvitationToken();
    const inserted = await adminClient
      .from('invitations')
      .insert({
        community_id: communityId,
        email: emails.invitee,
        role: 'owner',
        unit_id: unitA101,
        token_hash: hashInvitationToken(token),
        expires_at: invitationExpiresAt(),
        created_by: adminPersonId,
      })
      .select('id')
      .single();
    expect(inserted.error).toBeNull();

    // Vista previa pública (anon) sin filtrar el correo completo.
    const preview = await anon.rpc('get_invitation_by_token', { p_token: token });
    expect(preview.error).toBeNull();
    expect(preview.data).toMatchObject({
      community_name: `PH US1 ${suffix}`,
      role: 'owner',
      valid: true,
    });
    expect((preview.data as { email_hint: string }).email_hint).toContain('•••');

    const missing = await anon.rpc('get_invitation_by_token', { p_token: 'x'.repeat(43) });
    expect(missing.data).toBeNull();

    // Términos obligatorios.
    const noTerms = await inviteeClient.rpc('accept_invitation', {
      p_token: token,
      p_full_name: 'Luis Pérez',
      p_accept_terms: false,
    });
    expect(noTerms.error?.message).toMatch(/TERMS/i);

    const accepted = await inviteeClient.rpc('accept_invitation', {
      p_token: token,
      p_full_name: 'Luis Pérez',
      p_accept_terms: true,
    });
    expect(accepted.error).toBeNull();
    expect(accepted.data).toMatchObject({ community_id: communityId, role: 'owner' });

    // Reutilizar el token falla.
    const reused = await inviteeClient.rpc('accept_invitation', {
      p_token: token,
      p_accept_terms: true,
    });
    expect(reused.error?.message).toMatch(/ALREADY_USED/i);

    // La propietaria ahora ve solo su unidad (RLS) y su membresía/relación quedó creada.
    const units = await inviteeClient.from('units').select('code');
    expect(units.data).toEqual([{ code: 'A-101' }]);
    const memberships = await inviteeClient
      .from('memberships')
      .select('role')
      .eq('community_id', communityId);
    // RLS permite a cualquier miembro ver las membresías de su PH; la invitada
    // debe figurar con rol owner (una sola vez por persona/rol).
    expect(memberships.data).toContainEqual({ role: 'owner' });
    expect((memberships.data ?? []).filter((row) => row.role === 'owner')).toHaveLength(2);
    const relations = await inviteeClient
      .from('unit_relations')
      .select('unit_id, kind')
      .eq('community_id', communityId);
    expect(relations.data).toContainEqual({ unit_id: unitA101, kind: 'owner' });
    expect(relations.data).toHaveLength(2);

    // Invitación para otro correo: el usuario en sesión no puede aceptarla.
    const otherToken = createInvitationToken();
    await adminClient.from('invitations').insert({
      community_id: communityId,
      email: emails.invitedOther,
      role: 'tenant',
      unit_id: unitA101,
      token_hash: hashInvitationToken(otherToken),
      expires_at: invitationExpiresAt(),
      created_by: adminPersonId,
    });
    const wrongEmail = await inviteeClient.rpc('accept_invitation', {
      p_token: otherToken,
      p_accept_terms: true,
    });
    expect(wrongEmail.error?.message).toMatch(/EMAIL_MISMATCH/i);

    // Invitación expirada.
    const expiredToken = createInvitationToken();
    await adminClient.from('invitations').insert({
      community_id: communityId,
      email: emails.invitedOther,
      role: 'tenant',
      unit_id: unitA101,
      token_hash: hashInvitationToken(expiredToken),
      expires_at: new Date(Date.now() - 60_000).toISOString(),
      created_by: adminPersonId,
    });
    const otherClient = await signIn(emails.invitedOther);
    const expired = await otherClient.rpc('accept_invitation', {
      p_token: expiredToken,
      p_accept_terms: true,
    });
    expect(expired.error?.message).toMatch(/EXPIRED/i);

    // La propietaria no puede invitar (RLS de invitations: solo admin/staff).
    const forbiddenInvite = await inviteeClient.from('invitations').insert({
      community_id: communityId,
      email: 'intruso@test.noova.local',
      role: 'owner',
      unit_id: unitA101,
      token_hash: hashInvitationToken(createInvitationToken()),
      expires_at: invitationExpiresAt(),
    });
    expect(forbiddenInvite.error).not.toBeNull();
  });
});
