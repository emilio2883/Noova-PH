import { getCommunityRole } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';
import {
  allocateOrdinary,
  allocationTotals,
} from '@/modules/billing/billing';
import { isAdminRole } from '@/modules/communities/members';

type RouteParams = { params: Promise<{ id: string; periodId: string }> };

type UnitRow = { id: string; coefficient_bps: number };

/**
 * POST /api/communities/:id/billing-periods/:periodId/issue
 * Body: { ordinary_total_cents }. Emitir dos veces el mismo período devuelve el
 * resumen anterior (skipped_existing) sin duplicar cargos ni asientos.
 */
export async function POST(request: Request, { params }: RouteParams) {
  const { id, periodId } = await params;
  const auth = await requireApiContext(request, 'api.billing.issue');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId, log } = auth.ctx;

  const role = await getCommunityRole(supabase, user.id, id);
  if (!role) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!isAdminRole(role)) {
    return apiError(403, 'FORBIDDEN', 'Tu rol no permite emitir la facturación');
  }

  const body = await readJsonBody<{ ordinary_total_cents?: number | string }>(request);
  if (!body.ok) return body.response;

  const { data: periodRow, error: periodError } = await supabase
    .from('billing_periods')
    .select('id, period, status')
    .eq('id', periodId)
    .eq('community_id', id)
    .maybeSingle();
  if (periodError) return errorResponse(periodError);
  if (!periodRow) return apiError(404, 'NOT_FOUND', 'Período no encontrado');

  const { data: communityRow, error: communityError } = await supabase
    .from('communities')
    .select('reserve_rate_bps')
    .eq('id', id)
    .maybeSingle();
  if (communityError) return errorResponse(communityError);
  if (!communityRow) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');

  const { data: unitRows, error: unitsError } = await supabase
    .from('units')
    .select('id, coefficient_bps')
    .eq('community_id', id)
    .eq('status', 'active');
  if (unitsError) return errorResponse(unitsError);

  try {
    const total = Number(body.data.ordinary_total_cents);
    const units = ((unitRows ?? []) as UnitRow[]).map((unit) => ({
      id: unit.id,
      coefficientBps: Number(unit.coefficient_bps),
    }));
    const reserveRateBps = Number(
      (communityRow as { reserve_rate_bps: number }).reserve_rate_bps,
    );
    const allocations = allocateOrdinary(total, units, reserveRateBps);
    const totals = allocationTotals(allocations);

    const { data, error } = await supabase.rpc('issue_billing_period', {
      p_community_id: id,
      p_period_id: periodId,
      p_ordinary_total_cents: totals.ordinaryTotalCents,
      p_reserve_total_cents: totals.reserveTotalCents,
      p_lines: allocations.map((line) => ({
        unit_id: line.unitId,
        ordinary_cents: line.ordinaryCents,
        reserve_cents: line.reserveCents,
      })),
      p_idempotency_key:
        request.headers.get('idempotency-key') ?? `period:${periodId}`,
    });
    if (error) {
      log.warn({ err: error.message, community_id: id, period_id: periodId }, 'issue failed');
      return errorResponse(error);
    }

    const result = data as Record<string, unknown>;
    const replayed = Boolean(result.replayed);
    const created = Number(result.charges_created ?? 0);
    return jsonOk(
      {
        period_id: result.period_id,
        period: result.period,
        charges_created: replayed ? 0 : created,
        skipped_existing: replayed ? created : 0,
        total_cents: Number(result.total_cents),
        ordinary_total_cents: Number(result.ordinary_total_cents),
        reserve_total_cents: Number(result.reserve_total_cents),
        replayed,
      },
      requestId,
    );
  } catch (error) {
    return errorResponse(error);
  }
}
