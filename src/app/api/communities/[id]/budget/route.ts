import { getCommunityRole } from '@/lib/api/community-access';
import {
  apiError,
  errorResponse,
  jsonOk,
  readJsonBody,
  requireApiContext,
} from '@/lib/api/http';
import { DomainValidationError } from '@/lib/errors';
import {
  requiredReserveCents,
  validateBudgetInput,
} from '@/modules/billing/budget';
import { todayInPanama } from '@/modules/billing/late-fees';
import { isAdminRole } from '@/modules/communities/members';

type RouteParams = { params: Promise<{ id: string }> };

type BudgetRow = {
  id: string;
  year: number;
  status: string;
  reserve_annual_cents: number | string;
};

type BudgetLineRow = {
  id: string;
  category: string;
  kind: string;
  annual_cents: number | string;
  monthly_cents: number | string;
};

function parseYear(value: string | null): number {
  const fallback = Number(todayInPanama().slice(0, 4));
  if (!value) return fallback;
  const year = Number(value);
  if (!Number.isInteger(year) || year < 2020 || year > 2100) {
    throw new DomainValidationError('year', 'El año del presupuesto es inválido');
  }
  return year;
}

/** GET /api/communities/:id/budget?year=YYYY — presupuesto, fondo exigido y líneas. */
export async function GET(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.budget.get');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const role = await getCommunityRole(supabase, user.id, id);
  if (!role) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');

  try {
    const year = parseYear(new URL(request.url).searchParams.get('year'));
    const { data: communityRow, error: communityError } = await supabase
      .from('communities')
      .select('reserve_rate_bps')
      .eq('id', id)
      .maybeSingle();
    if (communityError) return errorResponse(communityError);
    if (!communityRow) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');

    const effectiveRateBps = Math.max(
      Number((communityRow as { reserve_rate_bps: number }).reserve_rate_bps ?? 100),
      100,
    );

    const [budgetResult, fundResult] = await Promise.all([
      supabase
        .from('budgets')
        .select('id, year, status, reserve_annual_cents, budget_lines(id, category, kind, annual_cents, monthly_cents)')
        .eq('community_id', id)
        .eq('year', year)
        .maybeSingle(),
      supabase
        .from('funds')
        .select('target_cents')
        .eq('community_id', id)
        .eq('kind', 'reserve')
        .maybeSingle(),
    ]);
    if (budgetResult.error) return errorResponse(budgetResult.error);
    if (fundResult.error) return errorResponse(fundResult.error);

    const budgetRow = budgetResult.data as unknown as (BudgetRow & { budget_lines: BudgetLineRow[] }) | null;
    let required = 0;
    let budget = null;
    if (budgetRow) {
      const lines = (budgetRow.budget_lines ?? []).map((line) => ({
        id: line.id,
        category: line.category,
        kind: line.kind,
        annual_cents: Number(line.annual_cents),
        monthly_cents: Number(line.monthly_cents),
      }));
      const income = lines
        .filter((line) => line.kind === 'income')
        .reduce((sum, line) => sum + line.annual_cents, 0);
      required = requiredReserveCents(income, effectiveRateBps);
      budget = {
        id: budgetRow.id,
        year: budgetRow.year,
        status: budgetRow.status,
        reserve_annual_cents: Number(budgetRow.reserve_annual_cents),
        lines,
      };
    }

    return jsonOk(
      {
        year,
        effective_rate_bps: effectiveRateBps,
        required_reserve_cents: required,
        budget,
        fund: fundResult.data
          ? { target_cents: Number((fundResult.data as { target_cents: number }).target_cents) }
          : null,
      },
      requestId,
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/** PUT /api/communities/:id/budget — guarda presupuesto anual validando fondo ≥ 1 %. */
export async function PUT(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.budget.put');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const role = await getCommunityRole(supabase, user.id, id);
  if (!role) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!isAdminRole(role)) return apiError(403, 'FORBIDDEN', 'Tu rol no permite editar el presupuesto');

  const body = await readJsonBody<{
    year?: number;
    reserve_annual_cents?: number;
    lines?: Array<{ category?: string; kind?: string; annual_cents?: number }>;
  }>(request);
  if (!body.ok) return body.response;

  try {
    const { data: communityRow, error: communityError } = await supabase
      .from('communities')
      .select('reserve_rate_bps')
      .eq('id', id)
      .maybeSingle();
    if (communityError) return errorResponse(communityError);
    if (!communityRow) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');

    const budget = validateBudgetInput({
      year: Number(body.data.year ?? todayInPanama().slice(0, 4)),
      reserveAnnualCents: Number(body.data.reserve_annual_cents),
      reserveRateBps: Number((communityRow as { reserve_rate_bps: number }).reserve_rate_bps ?? 100),
      lines: (body.data.lines ?? []).map((line) => ({
        category: String(line.category ?? ''),
        kind: String(line.kind ?? ''),
        annualCents: Number(line.annual_cents),
      })),
    });

    const { data, error } = await supabase.rpc('upsert_budget', {
      p_community_id: id,
      p_year: budget.year,
      p_reserve_annual_cents: budget.reserveAnnualCents,
      p_lines: budget.lines.map((line) => ({
        category: line.category,
        kind: line.kind,
        annual_cents: line.annualCents,
      })),
    });
    if (error) return errorResponse(error);

    return jsonOk({ budget: data }, requestId);
  } catch (error) {
    return errorResponse(error);
  }
}
