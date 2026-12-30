import { getCommunityRole } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';
import { assertIsoDate, todayInPanama } from '@/modules/billing/late-fees';
import { isAdminRole } from '@/modules/communities/members';

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/communities/:id/late-fees/run
 * Body: { cutoff_date?, idempotency_key? } o header `Idempotency-Key`.
 * Calcula recargos sobre cargos vencidos hasta la fecha de corte (America/Panama).
 */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.late-fees.run');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const role = await getCommunityRole(supabase, user.id, id);
  if (!role) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!isAdminRole(role)) return apiError(403, 'FORBIDDEN', 'Tu rol no permite ejecutar recargos');

  const body = await readJsonBody<{ cutoff_date?: string; idempotency_key?: string }>(request);
  if (!body.ok) return body.response;

  try {
    const cutoffDate =
      typeof body.data.cutoff_date === 'string' && body.data.cutoff_date.trim() !== ''
        ? assertIsoDate(body.data.cutoff_date.trim(), 'cutoff_date')
        : todayInPanama();
    const key =
      request.headers.get('idempotency-key') ??
      (typeof body.data.idempotency_key === 'string' && body.data.idempotency_key.trim() !== ''
        ? body.data.idempotency_key.trim()
        : `cutoff:${cutoffDate}`);

    const { data, error } = await supabase.rpc('run_late_fees', {
      p_community_id: id,
      p_cutoff_date: cutoffDate,
      p_idempotency_key: key,
    });
    if (error) return errorResponse(error);

    const result = data as Record<string, unknown>;
    return jsonOk(
      {
        run_id: result.run_id,
        cutoff_date: result.cutoff_date,
        fees_created: Number(result.fees_created ?? 0),
        total_cents: Number(result.total_cents ?? 0),
        replayed: Boolean(result.replayed),
      },
      requestId,
    );
  } catch (error) {
    return errorResponse(error);
  }
}
