import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { beforeAll, describe, expect, it } from 'vitest';
import { getAiAvailability } from '@/lib/agents/usage';
import { handleChatInbound } from '@/lib/agents/chat';
import { AI_OFF_HOURS_REPLY } from '@/modules/agents/schedule';
import { computeSubscription } from '@/modules/saas/plans';

/**
 * Integración P2-A (cierre de brechas): planes SaaS con prueba y límite de
 * unidades, horario de agentes, vehículos con RLS y derechos Ley 81
 * (exportación y supresión de datos personales).
 */

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey =
  process.env.SUPABASE_ANON_KEY ??
  process.env.SUPABASE_PUBLISHABLE_KEY ??
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY;

const enabled = process.env.RUN_INTEGRATION === '1' && Boolean(url && anonKey && serviceKey);
const describeIf = enabled ? describe : describe.skip;

const PASSWORD = 'NoovaPH-p2-2026!';
const suffix = Date.now().toString(36);
const emails = {
  admin: `p2-admin-${suffix}@test.noova.local`,
  owner: `p2-owner-${suffix}@test.noova.local`,
  owner2: `p2-owner2-${suffix}@test.noova.local`,
  outsider: `p2-outsider-${suffix}@test.noova.local`,
};

const APP_URL = 'http://localhost:3000';

describeIf('P2-A — planes SaaS, horario de agentes, vehículos y Ley 81', () => {
  let service: SupabaseClient;
  let adminClient: SupabaseClient;
  let ownerClient: SupabaseClient;
  let owner2Client: SupabaseClient;
  let outsiderClient: SupabaseClient;
  let communityId = '';
  let adminPersonId = '';
  let ownerPersonId = '';
  let owner2PersonId = '';
  let unitId = '';

  async function createUser(email: string): Promise<string> {
    const { data, error } = await service.auth.admin.createUser({
      email,
      password: PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: 'Usuario P2' },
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
    service = createClient(url as string, serviceKey as string, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const adminUserId = await createUser(emails.admin);
    const ownerUserId = await createUser(emails.owner);
    const owner2UserId = await createUser(emails.owner2);
    await createUser(emails.outsider);
    adminClient = await signIn(emails.admin);
    ownerClient = await signIn(emails.owner);
    owner2Client = await signIn(emails.owner2);
    outsiderClient = await signIn(emails.outsider);

    const created = await adminClient.rpc('create_community_for_current_user', {
      p_name: `PH P2 ${suffix}`,
      p_contact_name: 'Admin P2',
      p_province: 'Panamá',
      p_currency: 'USD',
      p_due_day: 10,
      p_late_fee_bps: 0,
      p_reserve_rate_bps: 100,
    });
    if (created.error) throw new Error(created.error.message);
    communityId = created.data as string;

    const adminPerson = await service.from('people').select('id').eq('auth_user_id', adminUserId).single();
    if (adminPerson.error) throw new Error(adminPerson.error.message);
    adminPersonId = (adminPerson.data as { id: string }).id;

    const imported = await adminClient.rpc('import_community_rows', {
      p_community_id: communityId,
      p_rows: [
        { tower: 'Torre A', code: 'A-101', area_m2: 90, coefficient_bps: 10_000, owner_name: null, owner_email: null, owner_phone: null },
      ],
      p_tolerance_bps: 0,
    });
    if (imported.error) throw new Error(imported.error.message);
    const units = await service.from('units').select('id').eq('community_id', communityId);
    unitId = ((units.data ?? []) as Array<{ id: string }>)[0]!.id;

    const ownerPerson = await service
      .from('people')
      .insert({ auth_user_id: ownerUserId, full_name: 'Ana Propietaria', email: emails.owner, phone_e164: '+50760001111' })
      .select('id')
      .single();
    if (ownerPerson.error) throw new Error(ownerPerson.error.message);
    ownerPersonId = (ownerPerson.data as { id: string }).id;
    await service.from('memberships').insert({ community_id: communityId, person_id: ownerPersonId, role: 'owner', status: 'active' });
    await service.from('unit_relations').insert({ community_id: communityId, unit_id: unitId, person_id: ownerPersonId, kind: 'owner' });

    const owner2Person = await service
      .from('people')
      .insert({ auth_user_id: owner2UserId, full_name: 'Luis Copropietario', email: emails.owner2 })
      .select('id')
      .single();
    if (owner2Person.error) throw new Error(owner2Person.error.message);
    owner2PersonId = (owner2Person.data as { id: string }).id;
    await service.from('memberships').insert({ community_id: communityId, person_id: owner2PersonId, role: 'owner', status: 'active' });
    await service.from('unit_relations').insert({ community_id: communityId, unit_id: unitId, person_id: owner2PersonId, kind: 'owner' });
  });

  it('suscripción: prueba de 30 días, límite de 15 unidades en Free, tarifas Pro/Volumen y RLS', async () => {
    const initial = await adminClient.rpc('community_subscription', { p_community_id: communityId });
    expect(initial.error).toBeNull();
    const sub = initial.data as {
      plan: string;
      status: string;
      effective_plan: string;
      in_trial: boolean;
      trial_ends_at: string | null;
      trial_days_left: number | null;
      active_units: number;
      unit_limit: number | null;
      monthly_fee_cents: number;
      over_limit: boolean;
      below_minimum_units: boolean;
    };
    expect(sub).toMatchObject({
      plan: 'pro',
      in_trial: true,
      effective_plan: 'pro',
      active_units: 1,
      unit_limit: null,
      monthly_fee_cents: 0,
      over_limit: false,
      below_minimum_units: false,
    });
    expect(sub.trial_ends_at).toBeTruthy();
    // Paridad TS ↔ RPC
    const parity = computeSubscription({
      plan: sub.plan as 'pro',
      status: sub.status,
      trialEndsAt: sub.trial_ends_at,
      activeUnits: sub.active_units,
      now: new Date(),
    });
    expect(parity).toMatchObject({
      inTrial: sub.in_trial,
      effectivePlan: sub.effective_plan,
      unitLimit: sub.unit_limit,
      monthlyFeeCents: sub.monthly_fee_cents,
      overLimit: sub.over_limit,
    });

    expect((await ownerClient.rpc('community_subscription', { p_community_id: communityId })).error?.message).toMatch(
      /FORBIDDEN/i,
    );
    expect(
      (await outsiderClient.rpc('community_subscription', { p_community_id: communityId })).error?.message,
    ).toMatch(/FORBIDDEN/i);

    // Prueba vencida + plan Free → límite 15.
    await service
      .from('communities')
      .update({ status: 'active', plan: 'free', trial_ends_at: new Date(Date.now() - 86_400_000).toISOString() })
      .eq('id', communityId);
    const free = await adminClient.rpc('community_subscription', { p_community_id: communityId });
    expect(free.data).toMatchObject({
      plan: 'free',
      in_trial: false,
      effective_plan: 'free',
      unit_limit: 15,
      monthly_fee_cents: 0,
      active_units: 1,
    });

    const bulk = (count: number, start: number) =>
      Array.from({ length: count }, (_, index) => ({
        community_id: communityId,
        code: `Z-${String(start + index).padStart(2, '0')}`,
        coefficient_bps: 0,
        status: 'active',
      }));
    // 1 + 15 = 16 > 15 → el trigger de límite rechaza toda la inserción.
    const tooMany = await service.from('units').insert(bulk(15, 1));
    expect(tooMany.error?.message).toMatch(/plan Free/i);
    const afterFail = await service.from('units').select('id').eq('community_id', communityId);
    expect((afterFail.data ?? []).length).toBe(1);
    // 1 + 14 = 15 → permitido.
    const ok14 = await service.from('units').insert(bulk(14, 1));
    expect(ok14.error).toBeNull();
    const oneMore = await service.from('units').insert(bulk(1, 99));
    expect(oneMore.error?.message).toMatch(/plan Free/i);

    // Upgrade a Pro: sin límite y tarifa 1,20/unidad.
    await service.from('communities').update({ plan: 'pro' }).eq('id', communityId);
    const oneMorePro = await service.from('units').insert(bulk(1, 99));
    expect(oneMorePro.error).toBeNull();
    const pro = await adminClient.rpc('community_subscription', { p_community_id: communityId });
    expect(pro.data).toMatchObject({ plan: 'pro', in_trial: false, active_units: 16, monthly_fee_cents: 1_920 });

    // Volumen: 0,90/unidad y aviso de mínimo de 100 unidades.
    await service.from('communities').update({ plan: 'volume' }).eq('id', communityId);
    const volume = await adminClient.rpc('community_subscription', { p_community_id: communityId });
    expect(volume.data).toMatchObject({
      plan: 'volume',
      active_units: 16,
      monthly_fee_cents: 1_440,
      below_minimum_units: true,
    });
  });

  it('horario de agentes: fuera de ventana responde derivación sin consumir IA', async () => {
    const fixed = new Date('2026-06-15T15:00:00.000Z'); // 10:00 en Panamá
    await service
      .from('community_ai_settings')
      .update({ agent_hours_enabled: true, agent_hours_start: 18, agent_hours_end: 22 })
      .eq('community_id', communityId);

    const closed = await getAiAvailability(service, communityId, fixed);
    expect(closed.availability).toMatchObject({ available: false, offHours: true, degraded: false });

    const conversation = await service
      .from('conversations')
      .insert({ community_id: communityId, channel: 'pwa', person_id: ownerPersonId, verified_at: fixed.toISOString() })
      .select('id')
      .single();
    if (conversation.error) throw new Error(conversation.error.message);
    const conversationId = (conversation.data as { id: string }).id;

    const before = await service.from('ai_usage').select('id').eq('community_id', communityId);
    const blocked = await handleChatInbound({
      service,
      communityId,
      conversationId,
      personId: ownerPersonId,
      role: 'owner',
      verified: true,
      text: '¿Cuál es el saldo de mi unidad?',
      channel: 'pwa',
      appUrl: APP_URL,
      deps: { now: () => fixed },
    });
    expect(blocked.reply).toBe(AI_OFF_HOURS_REPLY);
    const after = await service.from('ai_usage').select('id').eq('community_id', communityId);
    expect((after.data ?? []).length).toBe((before.data ?? []).length);
    const audit = await service
      .from('audit_log')
      .select('action, metadata')
      .eq('community_id', communityId)
      .eq('entity_id', conversationId)
      .eq('action', 'agent.message_blocked');
    expect((audit.data ?? []).length).toBeGreaterThanOrEqual(1);

    // Ventana 8–12 incluye las 10:00 → responde normal y consume créditos.
    await service
      .from('community_ai_settings')
      .update({ agent_hours_start: 8, agent_hours_end: 12 })
      .eq('community_id', communityId);
    const open = await getAiAvailability(service, communityId, fixed);
    expect(open.availability.available).toBe(true);
    const replied = await handleChatInbound({
      service,
      communityId,
      conversationId,
      personId: ownerPersonId,
      role: 'owner',
      verified: true,
      text: '¿Cuál es el saldo de mi unidad?',
      channel: 'pwa',
      appUrl: APP_URL,
      deps: { now: () => fixed },
    });
    expect(replied.reply).not.toBe(AI_OFF_HOURS_REPLY);
    expect(replied.reply.length).toBeGreaterThan(10);
    const usage = await service.from('ai_usage').select('id').eq('community_id', communityId);
    expect((usage.data ?? []).length).toBeGreaterThan(0);

    await service
      .from('community_ai_settings')
      .update({ agent_hours_enabled: false })
      .eq('community_id', communityId);
  });

  it('vehículos: RLS por unidad, alta solo staff y placa única por PH', async () => {
    const created = await adminClient
      .from('vehicles')
      .insert({
        community_id: communityId,
        unit_id: unitId,
        plate: 'ABC-123',
        kind: 'car',
        color: 'Gris',
        parking_spot: 'E-12',
        created_by_person_id: adminPersonId,
      })
      .select('id, plate, parking_spot')
      .single();
    expect(created.error).toBeNull();
    const vehicleId = (created.data as { id: string }).id;

    const ownerView = await ownerClient.from('vehicles').select('plate').eq('community_id', communityId);
    expect(ownerView.data).toEqual([{ plate: 'ABC-123' }]);
    const outsiderView = await outsiderClient.from('vehicles').select('id').eq('community_id', communityId);
    expect(outsiderView.data ?? []).toEqual([]);

    const ownerInsert = await ownerClient
      .from('vehicles')
      .insert({ community_id: communityId, unit_id: unitId, plate: 'XYZ-999' });
    expect(ownerInsert.error).not.toBeNull();

    const duplicate = await adminClient
      .from('vehicles')
      .insert({ community_id: communityId, unit_id: unitId, plate: 'ABC-123' });
    expect(duplicate.error?.message).toMatch(/duplicate|unique|llave/i);

    const adminView = await adminClient.from('vehicles').select('id').eq('community_id', communityId);
    expect((adminView.data ?? []).length).toBe(1);

    const removed = await adminClient.from('vehicles').delete().eq('id', vehicleId);
    expect(removed.error).toBeNull();
    const afterDelete = await service.from('vehicles').select('id').eq('community_id', communityId);
    expect(afterDelete.data ?? []).toEqual([]);
  });

  it('Ley 81: exportación de datos propios, solicitud de supresión, rechazo y anonimización', async () => {
    const exported = await ownerClient.rpc('export_my_data');
    expect(exported.error).toBeNull();
    const data = exported.data as {
      person: { email: string; full_name: string };
      memberships: Array<{ community_name: string; role: string }>;
      unit_relations: Array<{ unit_code: string }>;
      data_requests: unknown[];
    };
    expect(data.person).toMatchObject({ email: emails.owner, full_name: 'Ana Propietaria' });
    expect(data.memberships.some((m) => m.role === 'owner')).toBe(true);
    expect(data.unit_relations.map((u) => u.unit_code)).toContain('A-101');
    expect(data.data_requests).toEqual([]);

    const outsiderExport = await outsiderClient.rpc('export_my_data');
    expect(outsiderExport.error?.message).toMatch(/AUTH_REQUIRED/i);

    const request = await ownerClient.rpc('request_data_erasure', {
      p_note: 'Quiero ejercer mi derecho de supresión',
    });
    expect(request.error).toBeNull();
    const requestRow = request.data as { request_id: string; status: string; already_requested: boolean };
    expect(requestRow).toMatchObject({ status: 'pending', already_requested: false });
    const duplicate = await ownerClient.rpc('request_data_erasure', { p_note: null });
    expect(duplicate.data).toMatchObject({ request_id: requestRow.request_id, already_requested: true });

    const ownerResolve = await ownerClient.rpc('resolve_data_request', {
      p_request_id: requestRow.request_id,
      p_decision: 'completed',
      p_note: null,
    });
    expect(ownerResolve.error?.message).toMatch(/FORBIDDEN/i);

    // Solicitud del segundo propietario: se rechaza y sus datos quedan intactos.
    const secondRequest = await owner2Client.rpc('request_data_erasure', { p_note: null });
    expect(secondRequest.error).toBeNull();
    const rejected = await adminClient.rpc('resolve_data_request', {
      p_request_id: (secondRequest.data as { request_id: string }).request_id,
      p_decision: 'rejected',
      p_note: 'Solicitud duplicada',
    });
    expect(rejected.error).toBeNull();
    expect(rejected.data).toMatchObject({ status: 'rejected', kind: 'erasure' });
    const owner2Row = await service.from('people').select('email').eq('id', owner2PersonId).single();
    expect(owner2Row.data).toMatchObject({ email: emails.owner2 });

    // Se aprueba la supresión de Ana: anonimización + membresías revocadas.
    const resolved = await adminClient.rpc('resolve_data_request', {
      p_request_id: requestRow.request_id,
      p_decision: 'completed',
      p_note: 'Procesada',
    });
    expect(resolved.error).toBeNull();
    expect(resolved.data).toMatchObject({ status: 'completed', kind: 'erasure', person_id: ownerPersonId });
    const personRow = await service
      .from('people')
      .select('full_name, email, phone_e164, auth_user_id')
      .eq('id', ownerPersonId)
      .single();
    expect(personRow.data).toEqual({
      full_name: 'Titular suprimido',
      email: null,
      phone_e164: null,
      auth_user_id: null,
    });
    const memberships = await service.from('memberships').select('status').eq('person_id', ownerPersonId);
    expect(((memberships.data ?? []) as Array<{ status: string }>).every((m) => m.status === 'revoked')).toBe(true);

    const again = await adminClient.rpc('resolve_data_request', {
      p_request_id: requestRow.request_id,
      p_decision: 'completed',
      p_note: null,
    });
    expect(again.error?.message).toMatch(/CONFLICT/i);

    // Sin vínculo con auth, el export deja de estar disponible.
    const afterErasure = await ownerClient.rpc('export_my_data');
    expect(afterErasure.error?.message).toMatch(/AUTH_REQUIRED/i);

    const audit = await service
      .from('audit_log')
      .select('action')
      .eq('community_id', communityId)
      .in('action', ['privacy.erasure_requested', 'privacy.request_resolved']);
    const actions = new Set((audit.data ?? []).map((row) => (row as { action: string }).action));
    expect(actions.has('privacy.erasure_requested')).toBe(true);
    expect(actions.has('privacy.request_resolved')).toBe(true);
  });
});
