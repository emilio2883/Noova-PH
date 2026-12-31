import { apiError, errorResponse, jsonOk, requireApiContext } from '@/lib/api/http';
import { getCommunityRole } from '@/lib/api/community-access';
import { todayInPanama } from '@/modules/billing/late-fees';
import { assertCutoffDate, assertPeriod } from '@/modules/ledger/reports';

type RouteParams = { params: Promise<{ id: string }> };

const ALLOWED_ROLES = ['org_admin', 'admin', 'staff', 'board_member'];

/** GET /api/communities/:id/kpis?month=&as_of= — KPIs del panel (RPC community_kpis). */
export async function GET(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.kpis.get');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const role = await getCommunityRole(supabase, user.id, id);
  if (!role) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!ALLOWED_ROLES.includes(role)) {
    return apiError(403, 'FORBIDDEN', 'El panel financiero es solo para administración y junta directiva');
  }

  const searchParams = new URL(request.url).searchParams;
  const today = todayInPanama();
  try {
    const asOf = searchParams.get('as_of')?.trim() || today;
    const month = searchParams.get('month')?.trim() || asOf.slice(0, 7);
    assertCutoffDate(asOf);
    assertPeriod(month);
    const { data, error } = await supabase.rpc('community_kpis', {
      p_community_id: id,
      p_month: month,
      p_as_of: asOf,
    });
    if (error) return errorResponse(error);
    return jsonOk({ kpis: data }, requestId);
  } catch (error) {
    return errorResponse(error);
  }
}
