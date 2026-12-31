import { getCommunityRole } from '@/lib/api/community-access';
import { apiError, errorResponse, requireApiContext } from '@/lib/api/http';
import { loadKpiInput } from '@/lib/api/kpi-data';
import type { Currency } from '@/lib/money';
import { todayInPanama } from '@/modules/billing/late-fees';
import {
  KPI_KEYS,
  assertCutoffDate,
  assertPeriod,
  kpiCsv,
  type KpiKey,
} from '@/modules/ledger/reports';

type RouteParams = { params: Promise<{ id: string; kpi: string }> };

const ALLOWED_ROLES = ['org_admin', 'admin', 'staff', 'board_member'];

/**
 * GET /api/communities/:id/kpis/:kpi/export?month=&as_of= — CSV del drill-down
 * (FR-035). `:kpi` ∈ collection | expenses | cash | overdue | up_to_date.
 */
export async function GET(request: Request, { params }: RouteParams) {
  const { id, kpi } = await params;
  const auth = await requireApiContext(request, 'api.kpis.export');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  if (!(KPI_KEYS as readonly string[]).includes(kpi)) {
    return apiError(404, 'NOT_FOUND', 'KPI desconocido');
  }
  const role = await getCommunityRole(supabase, user.id, id);
  if (!role) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!ALLOWED_ROLES.includes(role)) {
    return apiError(403, 'FORBIDDEN', 'La exportación es solo para administración y junta directiva');
  }

  const searchParams = new URL(request.url).searchParams;
  const today = todayInPanama();
  try {
    const asOf = searchParams.get('as_of')?.trim() || today;
    const month = searchParams.get('month')?.trim() || asOf.slice(0, 7);
    assertCutoffDate(asOf);
    assertPeriod(month);

    const { data: communityData, error: communityError } = await supabase
      .from('communities')
      .select('currency')
      .eq('id', id)
      .maybeSingle();
    if (communityError) return errorResponse(communityError);
    if (!communityData) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
    const currency: Currency =
      (communityData as { currency: string }).currency === 'PAB' ? 'PAB' : 'USD';

    const input = await loadKpiInput(supabase, id, month, asOf, currency);
    const csv = kpiCsv(kpi as KpiKey, input);
    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="kpi-${kpi}-${asOf}.csv"`,
        'x-request-id': requestId,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
