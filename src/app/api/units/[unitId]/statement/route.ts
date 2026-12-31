import { apiError, errorResponse, jsonOk, requireApiContext } from '@/lib/api/http';
import { loadUnitStatement } from '@/lib/api/statement-data';
import { todayInPanama } from '@/modules/billing/late-fees';
import { validateStatementRange } from '@/modules/billing/statement';

type RouteParams = { params: Promise<{ unitId: string }> };

/** GET /api/units/:unitId/statement?from=&to= — estado de cuenta en JSON. */
export async function GET(request: Request, { params }: RouteParams) {
  const { unitId } = await params;
  const auth = await requireApiContext(request, 'api.units.statement');
  if (!auth.ok) return auth.response;
  const { supabase, requestId } = auth.ctx;

  const searchParams = new URL(request.url).searchParams;
  const today = todayInPanama();
  const from = searchParams.get('from') ?? `${today.slice(0, 4)}-01-01`;
  const to = searchParams.get('to') ?? today;

  try {
    validateStatementRange(from, to);
    const statement = await loadUnitStatement(supabase, unitId, from, to);
    if (!statement) return apiError(404, 'NOT_FOUND', 'Unidad no encontrada');
    return jsonOk(statement, requestId);
  } catch (error) {
    return errorResponse(error);
  }
}
