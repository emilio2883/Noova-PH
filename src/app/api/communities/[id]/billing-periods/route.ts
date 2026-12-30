import { getCommunityRole } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';
import { DomainValidationError } from '@/lib/errors';
import { isValidPeriod } from '@/modules/billing/billing';
import { isAdminRole } from '@/modules/communities/members';

type RouteParams = { params: Promise<{ id: string }> };

type PeriodRow = {
  id: string;
  period: string;
  status: string;
  due_date: string;
  issued_at: string | null;
  created_at: string;
};

/** GET /api/communities/:id/billing-periods — períodos con totales de cargos. */
export async function GET(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.billing.periods.list');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const role = await getCommunityRole(supabase, user.id, id);
  if (!role) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');

  const [periodsResult, chargesResult] = await Promise.all([
    supabase
      .from('billing_periods')
      .select('id, period, status, due_date, issued_at, created_at')
      .eq('community_id', id)
      .order('period', { ascending: false }),
    supabase
      .from('charges')
      .select('period_id, amount_cents')
      .eq('community_id', id)
      .not('period_id', 'is', null),
  ]);
  if (periodsResult.error) return errorResponse(periodsResult.error);
  if (chargesResult.error) return errorResponse(chargesResult.error);

  const totals = new Map<string, { count: number; totalCents: number }>();
  for (const row of (chargesResult.data ?? []) as Array<{
    period_id: string | null;
    amount_cents: number | string;
  }>) {
    if (!row.period_id) continue;
    const current = totals.get(row.period_id) ?? { count: 0, totalCents: 0 };
    totals.set(row.period_id, {
      count: current.count + 1,
      totalCents: current.totalCents + Number(row.amount_cents),
    });
  }

  const periods = ((periodsResult.data ?? []) as PeriodRow[]).map((period) => ({
    ...period,
    period: period.period.trim(),
    charges_count: totals.get(period.id)?.count ?? 0,
    total_cents: totals.get(period.id)?.totalCents ?? 0,
  }));

  return jsonOk({ periods }, requestId);
}

/** POST /api/communities/:id/billing-periods — crea (o devuelve) un período en borrador. */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.billing.periods.create');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const role = await getCommunityRole(supabase, user.id, id);
  if (!role) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!isAdminRole(role)) {
    return apiError(403, 'FORBIDDEN', 'Tu rol no permite crear períodos de facturación');
  }

  const body = await readJsonBody<{ period?: string }>(request);
  if (!body.ok) return body.response;

  try {
    const period = String(body.data.period ?? '').trim();
    if (!isValidPeriod(period)) {
      throw new DomainValidationError('period', 'El período debe tener el formato YYYY-MM');
    }
    const { data, error } = await supabase.rpc('create_billing_period', {
      p_community_id: id,
      p_period: period,
    });
    if (error) return errorResponse(error);
    return jsonOk({ period: { id: data as string, period, status: 'draft' } }, requestId, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
