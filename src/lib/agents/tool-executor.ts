import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { writeAgentAudit } from '@/lib/agents/audit';
import { searchKnowledge } from '@/lib/agents/knowledge';
import { DomainValidationError } from '@/lib/errors';
import type { Currency } from '@/lib/money';
import { extractExpenseFields } from '@/modules/agents/expense-extract';
import type { OrchestratorToolExecutor, ToolExecutionOutcome } from '@/modules/agents/orchestrator';
import {
  STAFF_ROLES,
  approvalExpiresAt,
  buildActionSummary,
  evaluateToolPolicy,
  type AgentRole,
  type ToolRisk,
} from '@/modules/agents/policies';
import { validateToolArgs } from '@/modules/agents/tools';
import { todayInPanama } from '@/modules/billing/late-fees';
import {
  chargeRemainingCents,
  outstandingCents,
  type OpenCharge,
} from '@/modules/payments/allocation';
import { feeForProvider, type OnlineMethod, type FeePayer } from '@/modules/payments/fees';
import { resolveProvider } from '@/modules/payments/providers/registry';
import { ProviderNotConfiguredError } from '@/modules/payments/providers/types';

export interface AgentToolContext {
  communityId: string;
  personId: string | null;
  role: string;
  verified: boolean;
  conversationId: string | null;
  currency: Currency;
  appUrl: string;
  requestId?: string | null;
  model?: string | null;
  promptVersion?: string | null;
}

export interface ToolExecutorDeps {
  now?: () => Date;
  providerId?: string | null;
}

interface UnitLite {
  id: string;
  code: string;
}

interface ChargeRow {
  id: string;
  unit_id: string;
  due_date: string;
  created_at: string;
  amount_cents: number | string;
  status: string;
  units: { code: string } | null;
}

interface AmenityRow {
  id: string;
  name: string;
  fee_cents: number | string;
  open_hour: number;
  close_hour: number;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'No se pudo completar la operación';
}

function addHours(time: string, hours: number): string {
  const [h, m] = time.split(':').map((part) => Number(part));
  const total = Math.min(23 * 60 + 59, (h ?? 0) * 60 + (m ?? 0) + hours * 60);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function hourOf(time: string): number {
  return Number(time.split(':')[0] ?? '0');
}

function daysBetween(fromDate: string, toDate: string): number {
  const from = Date.parse(`${fromDate}T00:00:00Z`);
  const to = Date.parse(`${toDate}T00:00:00Z`);
  if (Number.isNaN(from) || Number.isNaN(to)) return 0;
  return Math.max(0, Math.round((to - from) / 86_400_000));
}

function lastDayOfMonth(month: string): string {
  const [year, m] = month.split('-').map((part) => Number(part));
  const day = new Date(Date.UTC(year ?? 2026, m ?? 1, 0)).getUTCDate();
  return `${month}-${String(day).padStart(2, '0')}`;
}

interface Slot {
  start: string;
  end: string;
  available: boolean;
}

function buildSlots(openHour: number, closeHour: number): Array<{ start: string; end: string }> {
  const slots: Array<{ start: string; end: string }> = [];
  for (let hour = openHour; hour + 2 <= closeHour; hour += 2) {
    slots.push({
      start: `${String(hour).padStart(2, '0')}:00`,
      end: `${String(hour + 2).padStart(2, '0')}:00`,
    });
  }
  return slots;
}

async function allowedUnits(service: SupabaseClient, ctx: AgentToolContext): Promise<UnitLite[]> {
  const { data, error } = await service
    .from('units')
    .select('id, code')
    .eq('community_id', ctx.communityId)
    .eq('status', 'active')
    .order('code');
  if (error) throw new Error(error.message);
  const units = (data ?? []) as unknown as UnitLite[];
  if (STAFF_ROLES.includes(ctx.role as AgentRole)) return units;
  if (!ctx.personId) return [];
  const { data: relations, error: relationError } = await service
    .from('unit_relations')
    .select('unit_id')
    .eq('community_id', ctx.communityId)
    .eq('person_id', ctx.personId);
  if (relationError) throw new Error(relationError.message);
  const owned = new Set((relations ?? []).map((row) => (row as { unit_id: string }).unit_id));
  return units.filter((unit) => owned.has(unit.id));
}

interface UnitChargeInfo {
  openCharges: OpenCharge[];
  outstanding: number;
  overdueCents: number;
  nextDueDate: string | null;
  nextDueAmountCents: number;
}

async function loadUnitCharges(
  service: SupabaseClient,
  communityId: string,
  unitId: string,
  today: string,
): Promise<UnitChargeInfo> {
  const { data, error } = await service
    .from('charges')
    .select('id, due_date, created_at, amount_cents, status')
    .eq('community_id', communityId)
    .eq('unit_id', unitId)
    .in('status', ['open', 'partial']);
  if (error) throw new Error(error.message);
  const charges = (data ?? []) as unknown as Array<{
    id: string;
    due_date: string;
    created_at: string;
    amount_cents: number | string;
    status: string;
  }>;
  const paidByCharge = new Map<string, number>();
  if (charges.length > 0) {
    const { data: allocationData, error: allocationError } = await service
      .from('payment_allocations')
      .select('charge_id, amount_cents, payments!inner(status)')
      .eq('community_id', communityId)
      .in(
        'charge_id',
        charges.map((charge) => charge.id),
      )
      .eq('payments.status', 'succeeded');
    if (allocationError) throw new Error(allocationError.message);
    for (const row of (allocationData ?? []) as unknown as Array<{
      charge_id: string;
      amount_cents: number | string;
    }>) {
      paidByCharge.set(row.charge_id, (paidByCharge.get(row.charge_id) ?? 0) + Number(row.amount_cents));
    }
  }
  const openCharges: OpenCharge[] = charges.map((charge) => ({
    id: charge.id,
    dueDate: charge.due_date,
    createdAt: charge.created_at,
    amountCents: Number(charge.amount_cents),
    paidCents: paidByCharge.get(charge.id) ?? 0,
    status: charge.status,
  }));
  const outstanding = outstandingCents(openCharges);
  const overdue = openCharges
    .filter((charge) => chargeRemainingCents(charge) > 0 && charge.dueDate < today)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const overdueCents = overdue.reduce((sum, charge) => sum + chargeRemainingCents(charge), 0);
  const upcoming = openCharges
    .filter((charge) => chargeRemainingCents(charge) > 0 && charge.dueDate >= today)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const nextDueDate = upcoming[0]?.dueDate ?? overdue[0]?.dueDate ?? null;
  const nextDueAmountCents = upcoming[0]
    ? chargeRemainingCents(upcoming[0])
    : overdueCents;
  return { openCharges, outstanding, overdueCents, nextDueDate, nextDueAmountCents };
}

async function loadBalances(
  service: SupabaseClient,
  communityId: string,
  unitIds: readonly string[],
): Promise<Map<string, number>> {
  const balances = new Map<string, number>();
  if (unitIds.length === 0) return balances;
  const { data, error } = await service
    .from('unit_balances')
    .select('unit_id, balance_cents')
    .eq('community_id', communityId)
    .in('unit_id', [...unitIds]);
  if (error) throw new Error(error.message);
  for (const row of (data ?? []) as unknown as Array<{ unit_id: string; balance_cents: number | string }>) {
    balances.set(row.unit_id, Number(row.balance_cents));
  }
  return balances;
}

async function findAmenity(
  service: SupabaseClient,
  communityId: string,
  name: string | null,
): Promise<AmenityRow | null> {
  let query = service
    .from('amenities')
    .select('id, name, fee_cents, open_hour, close_hour')
    .eq('community_id', communityId);
  if (name) query = query.ilike('name', `%${name}%`);
  const { data, error } = await query.order('name').limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as unknown as AmenityRow | null) ?? null;
}

async function proposeAction(
  service: SupabaseClient,
  ctx: AgentToolContext,
  toolName: string,
  risk: ToolRisk,
  args: Record<string, unknown>,
  deps: ToolExecutorDeps,
): Promise<ToolExecutionOutcome> {
  const summary = buildActionSummary(toolName, args);
  const now = deps.now?.() ?? new Date();
  const expiresAt = approvalExpiresAt(now);
  const { data, error } = await service
    .from('agent_actions')
    .insert({
      community_id: ctx.communityId,
      conversation_id: ctx.conversationId,
      tool_name: toolName,
      risk,
      args,
      summary,
      status: 'pending_approval',
      requested_by_person_id: ctx.personId,
      requested_by_role: ctx.role,
      model: ctx.model ?? null,
      prompt_version: ctx.promptVersion ?? null,
      expires_at: expiresAt,
    })
    .select('id')
    .single();
  if (error) throw new Error(error.message);
  const actionId = (data as { id: string }).id;
  await writeAgentAudit(service, {
    communityId: ctx.communityId,
    actorType: 'agent',
    actorId: ctx.personId ?? 'agent',
    action: 'agent.action_proposed',
    entityType: 'agent_action',
    entityId: actionId,
    metadata: { tool: toolName, risk, summary },
    requestId: ctx.requestId,
  });
  return {
    ok: true,
    result: { status: 'pending_approval', actionId, summary },
    pendingApproval: { actionId, summary },
  };
}

/**
 * Ejecuta una herramienta del catálogo con policy engine (rol + verificación),
 * validación Zod de argumentos, aislamiento por community_id y auditoría.
 * Las herramientas money/publish nunca se ejecutan aquí: crean una acción
 * pendiente de aprobación humana (FR-047/FR-049).
 */
export async function runTool(
  service: SupabaseClient,
  ctx: AgentToolContext,
  name: string,
  rawArgs: unknown,
  deps: ToolExecutorDeps = {},
): Promise<ToolExecutionOutcome> {
  const decision = evaluateToolPolicy(name, { role: ctx.role, verified: ctx.verified });
  if (!decision.allowed) {
    await writeAgentAudit(service, {
      communityId: ctx.communityId,
      actorType: 'agent',
      actorId: ctx.personId ?? 'anonymous',
      action: 'agent.tool_denied',
      entityType: 'tool',
      entityId: name.slice(0, 80),
      metadata: { tool: name, role: ctx.role, verified: ctx.verified, reason: decision.reason },
      requestId: ctx.requestId,
    });
    return { ok: false, result: { error: decision.reason ?? 'Acción no permitida' } };
  }
  const validated = validateToolArgs(name, rawArgs);
  if (!validated.ok) return { ok: false, result: { error: validated.error } };
  const args = validated.args;
  const today = todayInPanama(deps.now?.() ?? new Date());

  try {
    switch (name) {
      case 'get_my_balance': {
        const units = await allowedUnits(service, ctx);
        if (typeof args.unit_id === 'string' && !units.some((unit) => unit.id === args.unit_id)) {
          throw new DomainValidationError('unit_id', 'La unidad indicada no pertenece al residente');
        }
        const targets =
          typeof args.unit_id === 'string'
            ? units.filter((unit) => unit.id === args.unit_id)
            : units;
        const balances = await loadBalances(
          service,
          ctx.communityId,
          targets.map((unit) => unit.id),
        );
        const rows = [];
        for (const unit of targets) {
          const info = await loadUnitCharges(service, ctx.communityId, unit.id, today);
          rows.push({
            unitId: unit.id,
            code: unit.code,
            balanceCents: balances.get(unit.id) ?? 0,
            overdueCents: info.overdueCents,
            nextDueDate: info.nextDueDate,
            nextDueAmountCents: info.nextDueAmountCents,
          });
        }
        return { ok: true, result: { asOf: today, units: rows } };
      }

      case 'create_payment_link': {
        const units = await allowedUnits(service, ctx);
        const unit =
          typeof args.unit_id === 'string'
            ? units.find((item) => item.id === args.unit_id)
            : units[0];
        if (typeof args.unit_id === 'string' && !unit) {
          throw new DomainValidationError('unit_id', 'La unidad indicada no pertenece al residente');
        }
        if (!unit) {
          return {
            ok: false,
            result: { error: 'No tienes una unidad vinculada para generar un enlace de pago.' },
          };
        }
        const info = await loadUnitCharges(service, ctx.communityId, unit.id, today);
        if (info.outstanding <= 0) {
          return { ok: false, result: { error: 'La unidad no tiene cargos pendientes de pago.' } };
        }
        let amountCents = info.outstanding;
        if (args.amount_cents !== undefined) {
          const requested = Number(args.amount_cents);
          if (!Number.isSafeInteger(requested) || requested <= 0 || requested > info.outstanding) {
            return {
              ok: false,
              result: {
                error: `El monto debe ser positivo y no superar el saldo pendiente (US$ ${(info.outstanding / 100).toFixed(2)}).`,
              },
            };
          }
          amountCents = requested;
        }
        let provider;
        try {
          provider = resolveProvider(deps.providerId ?? null, { appUrl: ctx.appUrl });
        } catch (error) {
          if (error instanceof ProviderNotConfiguredError) {
            return { ok: false, result: { error: error.message } };
          }
          throw error;
        }
        const method: OnlineMethod = provider.id === 'paguelofacil' ? 'card' : 'yappy';
        const feePayer: FeePayer = 'resident';
        const fee = feeForProvider(provider.id, method, amountCents, feePayer);
        const intentId = randomUUID();
        const key = `agent:${ctx.conversationId ?? 'chat'}:${intentId}`;
        const providerResult = await provider.createIntent({
          intentId,
          communityId: ctx.communityId,
          unitId: unit.id,
          amountCents,
          currency: ctx.currency,
          description: `Cuota ${unit.code} · pago asistido`,
          method,
          feePayer,
          returnUrl: `${ctx.appUrl}/pagar/${intentId}`,
          customerEmail: null,
        });
        const created = await service.rpc('create_payment_intent', {
          p_id: intentId,
          p_community_id: ctx.communityId,
          p_unit_id: unit.id,
          p_provider: provider.id,
          p_method: method,
          p_amount_cents: amountCents,
          p_fee_cents: providerResult.feeCents ?? fee.feeCents,
          p_fee_payer: feePayer,
          p_charge_cents: providerResult.chargeCents ?? fee.chargeCents,
          p_net_cents: providerResult.netCents ?? fee.netCents,
          p_currency: ctx.currency,
          p_provider_ref: providerResult.providerRef,
          p_checkout_url: providerResult.checkoutUrl,
          p_qr_data: providerResult.qrData,
          p_idempotency_key: key,
          p_expires_at: providerResult.expiresAt ?? new Date(Date.now() + 30 * 60_000).toISOString(),
        });
        if (created.error) throw new Error(created.error.message);
        const createdRow = (created.data as { intent?: { checkout_url?: string | null } }).intent;
        await writeAgentAudit(service, {
          communityId: ctx.communityId,
          actorType: 'agent',
          actorId: ctx.personId ?? 'agent',
          action: 'payment.intent_created',
          entityType: 'payment_intent',
          entityId: intentId,
          metadata: { amount_cents: amountCents, provider: provider.id, source: 'agent' },
          requestId: ctx.requestId,
        });
        return {
          ok: true,
          result: {
            intentId,
            checkoutUrl:
              providerResult.checkoutUrl ?? createdRow?.checkout_url ?? `${ctx.appUrl}/pagar/${intentId}`,
            amountCents,
            feeCents: Number(providerResult.feeCents ?? fee.feeCents),
            unitCode: unit.code,
          },
        };
      }

      case 'list_delinquents': {
        const minDays = Number(args.min_days ?? 0);
        const limit = Math.min(Number(args.limit ?? 10), 50);
        const { data, error } = await service
          .from('charges')
          .select('id, unit_id, due_date, created_at, amount_cents, status, units(code)')
          .eq('community_id', ctx.communityId)
          .in('status', ['open', 'partial']);
        if (error) throw new Error(error.message);
        const charges = (data ?? []) as unknown as ChargeRow[];
        const paidByCharge = new Map<string, number>();
        if (charges.length > 0) {
          const { data: allocationData, error: allocationError } = await service
            .from('payment_allocations')
            .select('charge_id, amount_cents, payments!inner(status)')
            .eq('community_id', ctx.communityId)
            .in(
              'charge_id',
              charges.map((charge) => charge.id),
            )
            .eq('payments.status', 'succeeded');
          if (allocationError) throw new Error(allocationError.message);
          for (const row of (allocationData ?? []) as unknown as Array<{
            charge_id: string;
            amount_cents: number | string;
          }>) {
            paidByCharge.set(row.charge_id, (paidByCharge.get(row.charge_id) ?? 0) + Number(row.amount_cents));
          }
        }
        const byUnit = new Map<
          string,
          { unitCode: string; overdueCents: number; balanceCents: number; oldestDue: string }
        >();
        for (const charge of charges) {
          const remaining = Math.max(0, Number(charge.amount_cents) - (paidByCharge.get(charge.id) ?? 0));
          if (remaining <= 0) continue;
          const current = byUnit.get(charge.unit_id) ?? {
            unitCode: charge.units?.code ?? '—',
            overdueCents: 0,
            balanceCents: 0,
            oldestDue: today,
          };
          current.balanceCents += remaining;
          if (charge.due_date < today) {
            current.overdueCents += remaining;
            if (charge.due_date < current.oldestDue) current.oldestDue = charge.due_date;
          }
          byUnit.set(charge.unit_id, current);
        }
        const rows = [...byUnit.values()]
          .filter((item) => item.overdueCents > 0)
          .map((item) => ({
            unitCode: item.unitCode,
            overdueCents: item.overdueCents,
            balanceCents: item.balanceCents,
            daysOverdue: daysBetween(item.oldestDue, today),
          }))
          .filter((item) => item.daysOverdue >= minDays)
          .sort((a, b) => b.overdueCents - a.overdueCents || a.unitCode.localeCompare(b.unitCode))
          .slice(0, limit);
        return { ok: true, result: { asOf: today, rows } };
      }

      case 'get_month_summary': {
        const month = typeof args.month === 'string' ? args.month : today.slice(0, 7);
        const currentMonth = today.slice(0, 7);
        const asOf = month === currentMonth ? today : month < currentMonth ? lastDayOfMonth(month) : today;
        const { data, error } = await service.rpc('community_kpis', {
          p_community_id: ctx.communityId,
          p_month: month,
          p_as_of: asOf,
        });
        if (error) throw new Error(error.message);
        const row = data as Record<string, number | string>;
        return {
          ok: true,
          result: {
            month,
            asOf,
            collectionCents: Number(row.collection_cents ?? 0),
            expensesCents: Number(row.expenses_cents ?? 0),
            cashCents: Number(row.cash_cents ?? 0),
            overdueCents: Number(row.overdue_cents ?? 0),
            delinquencyRateBps: Number(row.delinquency_rate_bps ?? 0),
            unitsUpToDate: Number(row.units_up_to_date ?? 0),
            unitsTotal: Number(row.units_total ?? 0),
          },
        };
      }

      case 'check_amenity_availability': {
        const amenity = await findAmenity(
          service,
          ctx.communityId,
          typeof args.amenity === 'string' ? args.amenity : null,
        );
        if (!amenity) {
          return { ok: false, result: { error: 'No encontré esa área común en la PH.' } };
        }
        const date = typeof args.date === 'string' ? args.date : today;
        const { data: reservationData, error: reservationError } = await service
          .from('reservations')
          .select('start_time, end_time')
          .eq('community_id', ctx.communityId)
          .eq('amenity_id', amenity.id)
          .eq('reservation_date', date)
          .neq('status', 'cancelled');
        if (reservationError) throw new Error(reservationError.message);
        const reservations = (reservationData ?? []) as unknown as Array<{
          start_time: string;
          end_time: string;
        }>;
        const slots: Slot[] = buildSlots(amenity.open_hour, amenity.close_hour).map((slot) => ({
          ...slot,
          available: !reservations.some(
            (reservation) =>
              reservation.start_time < slot.end && reservation.end_time > slot.start,
          ),
        }));
        const free = slots.filter((slot) => slot.available);
        const note =
          free.length > 0
            ? `${amenity.name} el ${date}: ${free.length} de ${slots.length} bloques disponibles (${free.map((slot) => `${slot.start}–${slot.end}`).join(', ')}).`
            : `${amenity.name} el ${date} no tiene bloques disponibles.`;
        return { ok: true, result: { amenity: amenity.name, date, slots, note } };
      }

      case 'create_reservation': {
        const amenity = await findAmenity(service, ctx.communityId, String(args.amenity));
        if (!amenity) {
          return {
            ok: false,
            result: { message: `No encontré el área común "${String(args.amenity)}" en la PH.` },
          };
        }
        const date = String(args.date);
        if (date < today) {
          return { ok: false, result: { message: 'No puedo reservar en una fecha pasada.' } };
        }
        const start = typeof args.start_time === 'string' ? args.start_time : '10:00';
        const end = addHours(start, 2);
        if (hourOf(start) < amenity.open_hour || hourOf(end) > amenity.close_hour) {
          return {
            ok: false,
            result: {
              message: `El horario de ${amenity.name} es de ${String(amenity.open_hour).padStart(2, '0')}:00 a ${String(amenity.close_hour).padStart(2, '0')}:00.`,
            },
          };
        }
        const units = await allowedUnits(service, ctx);
        const unit = units[0] ?? null;
        if (unit) {
          const info = await loadUnitCharges(service, ctx.communityId, unit.id, today);
          if (info.overdueCents > 0) {
            return {
              ok: false,
              result: {
                message: `No pude crear la reserva: la unidad ${unit.code} tiene cargos vencidos por US$ ${(info.overdueCents / 100).toFixed(2)}. Ponte al día para reservar áreas comunes.`,
              },
            };
          }
        }
        const { data: conflicts, error: conflictError } = await service
          .from('reservations')
          .select('id')
          .eq('community_id', ctx.communityId)
          .eq('amenity_id', amenity.id)
          .eq('reservation_date', date)
          .neq('status', 'cancelled')
          .lt('start_time', end)
          .gt('end_time', start);
        if (conflictError) throw new Error(conflictError.message);
        if ((conflicts ?? []).length > 0) {
          return {
            ok: false,
            result: {
              message: `${amenity.name} no está disponible el ${date} de ${start} a ${end}.`,
            },
          };
        }
        const totalCents = Number(amenity.fee_cents);
        const status = totalCents > 0 ? 'pending_payment' : 'confirmed';
        const inserted = await service
          .from('reservations')
          .insert({
            community_id: ctx.communityId,
            amenity_id: amenity.id,
            unit_id: unit?.id ?? null,
            person_id: ctx.personId,
            reservation_date: date,
            start_time: start,
            end_time: end,
            status,
            total_cents: totalCents,
          })
          .select('id')
          .single();
        if (inserted.error) {
          if (inserted.error.code === '23505') {
            return {
              ok: false,
              result: {
                message: `${amenity.name} no está disponible el ${date} de ${start} a ${end}.`,
              },
            };
          }
          throw new Error(inserted.error.message);
        }
        const reservationId = (inserted.data as { id: string }).id;
        await writeAgentAudit(service, {
          communityId: ctx.communityId,
          actorType: 'agent',
          actorId: ctx.personId ?? 'agent',
          action: 'reservation.created',
          entityType: 'reservation',
          entityId: reservationId,
          metadata: { amenity: amenity.name, date, start, end },
          requestId: ctx.requestId,
        });
        const message =
          status === 'confirmed'
            ? `Reserva confirmada: ${amenity.name} el ${date} de ${start} a ${end}${unit ? ` (unidad ${unit.code})` : ''}.`
            : `Reserva registrada con pago pendiente (US$ ${(totalCents / 100).toFixed(2)}): ${amenity.name} el ${date} de ${start} a ${end}.`;
        return {
          ok: true,
          result: { reservation_id: reservationId, status, total_cents: totalCents, message },
        };
      }

      case 'search_regulations': {
        const query = String(args.query);
        const citations = await searchKnowledge(service, ctx.communityId, query, 3);
        if (citations.length === 0) {
          await service
            .from('knowledge_gaps')
            .insert({ community_id: ctx.communityId, question: query.slice(0, 400) });
          return { ok: true, result: { found: false, citations: [] } };
        }
        return {
          ok: true,
          result: {
            found: true,
            answer: citations[0]!.quote.slice(0, 500),
            citations: citations.map((citation) => ({
              chunkId: citation.chunkId,
              documentId: citation.documentId,
              title: citation.title,
              version: citation.version,
              page: citation.page,
              quote: citation.quote.slice(0, 300),
              score: Number(citation.score.toFixed(4)),
            })),
          },
        };
      }

      case 'create_ticket': {
        const units = await allowedUnits(service, ctx);
        const unit = units[0] ?? null;
        const created = await service.rpc('agent_create_ticket', {
          p_community_id: ctx.communityId,
          p_unit_id: unit?.id ?? null,
          p_person_id: ctx.personId,
          p_category: String(args.category),
          p_description: String(args.description),
          p_media_url: typeof args.media_url === 'string' ? args.media_url : null,
        });
        if (created.error) throw new Error(created.error.message);
        const rawTicket = created.data as Record<string, unknown>;
        const ticket = {
          ticketId: rawTicket.ticket_id,
          trackingCode: rawTicket.tracking_code,
          folio: rawTicket.folio,
          category: rawTicket.category,
          status: rawTicket.status,
          slaDueAt: rawTicket.sla_due_at,
        };
        await writeAgentAudit(service, {
          communityId: ctx.communityId,
          actorType: 'agent',
          actorId: ctx.personId ?? 'agent',
          action: 'ticket.created',
          entityType: 'ticket',
          entityId: String(ticket.ticketId ?? ''),
          metadata: { folio: ticket.folio, category: ticket.category },
          requestId: ctx.requestId,
        });
        return { ok: true, result: ticket };
      }

      case 'draft_expense_from_document': {
        const text = typeof args.text === 'string' ? args.text.trim() : '';
        const mediaUrl = typeof args.media_url === 'string' ? args.media_url : null;
        if (text.length < 5 && !mediaUrl) {
          return {
            ok: false,
            result: { error: 'Necesito el texto o la imagen de la factura para crear el borrador.' },
          };
        }
        const extracted = extractExpenseFields(text, today);
        if (!extracted) {
          return {
            ok: false,
            result: {
              error:
                'No pude extraer el monto de la factura. Indica el total (por ejemplo: Total: 120.50) e intenta de nuevo.',
            },
          };
        }
        const inserted = await service
          .from('expense_drafts')
          .insert({
            community_id: ctx.communityId,
            status: 'draft',
            vendor: extracted.vendor,
            expense_date: extracted.expenseDate,
            amount_cents: extracted.amountCents,
            tax_cents: extracted.taxCents,
            currency: extracted.currency,
            category: extracted.category,
            confidence_pct: extracted.confidencePct,
            source_text: text.length > 0 ? text.slice(0, 4000) : null,
            media_url: mediaUrl,
            created_by_person_id: ctx.personId,
          })
          .select('id')
          .single();
        if (inserted.error) throw new Error(inserted.error.message);
        const draftId = (inserted.data as { id: string }).id;
        await writeAgentAudit(service, {
          communityId: ctx.communityId,
          actorType: 'agent',
          actorId: ctx.personId ?? 'agent',
          action: 'expense.draft_created',
          entityType: 'expense_draft',
          entityId: draftId,
          metadata: {
            vendor: extracted.vendor,
            amount_cents: extracted.amountCents,
            category: extracted.category,
            confidence_pct: extracted.confidencePct,
          },
          requestId: ctx.requestId,
        });
        return {
          ok: true,
          result: {
            draftId,
            vendor: extracted.vendor,
            expenseDate: extracted.expenseDate,
            amountCents: extracted.amountCents,
            taxCents: extracted.taxCents,
            currency: extracted.currency,
            category: extracted.category,
            confidencePct: extracted.confidencePct,
          },
        };
      }

      case 'confirm_expense': {
        const draftId = String(args.draft_id);
        const { data: draft, error: draftError } = await service
          .from('expense_drafts')
          .select('id, status, vendor, amount_cents')
          .eq('id', draftId)
          .eq('community_id', ctx.communityId)
          .maybeSingle();
        if (draftError) throw new Error(draftError.message);
        if (!draft) {
          return {
            ok: false,
            result: { error: 'No encontré ese borrador de gasto en esta PH.' },
          };
        }
        if ((draft as { status: string }).status !== 'draft') {
          return { ok: false, result: { error: 'El borrador de gasto ya no está pendiente.' } };
        }
        return proposeAction(service, ctx, 'confirm_expense', 'money', args, deps);
      }

      case 'draft_announcement': {
        const topic = String(args.topic).trim();
        const cleaned =
          topic
            .replace(
              /^(por favor[,\s]+)?(redacta|escribe|prepara|genera|crea)(me)?\s+(un\s+|una\s+)?(borrador\s+de\s+)?comunicado(\s+(sobre|acerca\s+de|de|:))?\s*/i,
              '',
            )
            .replace(/[.]+$/, '')
            .trim() || topic;
        const titleSource = cleaned.replace(/^(el|la|los|las)\s+/i, '');
        const title = (titleSource.charAt(0).toUpperCase() + titleSource.slice(1)).slice(0, 80);
        const { data: community } = await service
          .from('communities')
          .select('name')
          .eq('id', ctx.communityId)
          .maybeSingle();
        const communityName = (community as { name?: string } | null)?.name ?? 'la administración';
        const body = [
          `Estimados residentes de ${communityName}:`,
          '',
          `Les informamos que ${cleaned.charAt(0).toLowerCase()}${cleaned.slice(1)}.`,
          '',
          'Quedamos atentos a cualquier consulta por los canales oficiales.',
          '',
          'Atentamente,',
          `Administración de ${communityName}`,
        ].join('\n');
        const inserted = await service
          .from('announcements')
          .insert({
            community_id: ctx.communityId,
            title,
            body,
            status: 'draft',
            created_by_person_id: ctx.personId,
          })
          .select('id')
          .single();
        if (inserted.error) throw new Error(inserted.error.message);
        const draftId = (inserted.data as { id: string }).id;
        await writeAgentAudit(service, {
          communityId: ctx.communityId,
          actorType: 'agent',
          actorId: ctx.personId ?? 'agent',
          action: 'announcement.draft_created',
          entityType: 'announcement',
          entityId: draftId,
          metadata: { title },
          requestId: ctx.requestId,
        });
        return { ok: true, result: { draftId, title, body } };
      }

      case 'publish_announcement': {
        const draftId = String(args.draft_id);
        const { data: announcement, error: announcementError } = await service
          .from('announcements')
          .select('id, status, title')
          .eq('id', draftId)
          .eq('community_id', ctx.communityId)
          .maybeSingle();
        if (announcementError) throw new Error(announcementError.message);
        if (!announcement) {
          return { ok: false, result: { error: 'No encontré ese comunicado en esta PH.' } };
        }
        if ((announcement as { status: string }).status === 'published') {
          return { ok: false, result: { error: 'El comunicado ya está publicado.' } };
        }
        return proposeAction(service, ctx, 'publish_announcement', 'publish', args, deps);
      }

      case 'handoff_to_human': {
        const inserted = await service
          .from('handoffs')
          .insert({
            community_id: ctx.communityId,
            conversation_id: ctx.conversationId,
            person_id: ctx.personId,
            reason: String(args.reason).slice(0, 200),
            summary: String(args.summary).slice(0, 1000),
          })
          .select('id')
          .single();
        if (inserted.error) throw new Error(inserted.error.message);
        const handoffId = (inserted.data as { id: string }).id;
        if (ctx.conversationId) {
          await service
            .from('conversations')
            .update({ status: 'handoff', updated_at: new Date().toISOString() })
            .eq('id', ctx.conversationId)
            .eq('community_id', ctx.communityId);
        }
        await writeAgentAudit(service, {
          communityId: ctx.communityId,
          actorType: 'agent',
          actorId: ctx.personId ?? 'agent',
          action: 'agent.handoff_created',
          entityType: 'handoff',
          entityId: handoffId,
          metadata: { reason: String(args.reason).slice(0, 200) },
          requestId: ctx.requestId,
        });
        return { ok: true, result: { handoffId } };
      }

      default:
        return { ok: false, result: { error: `Herramienta no implementada: ${name}` } };
    }
  } catch (error) {
    return { ok: false, result: { error: errorMessage(error) } };
  }
}

export function createToolExecutor(
  service: SupabaseClient,
  ctx: AgentToolContext,
  deps: ToolExecutorDeps = {},
): OrchestratorToolExecutor {
  return async (call) => runTool(service, ctx, call.name, call.args, deps);
}
