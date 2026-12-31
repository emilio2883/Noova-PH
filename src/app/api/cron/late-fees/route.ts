import { createClient } from '@supabase/supabase-js';
import { apiError, errorResponse, jsonOk } from '@/lib/api/http';
import { assertIsoDate, todayInPanama } from '@/modules/billing/late-fees';

export const dynamic = 'force-dynamic';

type CommunityRow = { id: string; name: string; late_fee_bps: number };

/**
 * POST /api/cron/late-fees — corrida programada de recargos por mora.
 * Requiere `Authorization: Bearer <CRON_SECRET>`. Corre para todas las PH con
 * mora configurada (o para `community_id` si se indica). Idempotente por corte.
 */
export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return apiError(503, 'UNAVAILABLE', 'CRON_SECRET no está configurado');
  if (request.headers.get('authorization') !== `Bearer ${secret}`) {
    return apiError(401, 'UNAUTHENTICATED', 'Token de cron inválido');
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    return apiError(503, 'UNAVAILABLE', 'Supabase service role no está configurado');
  }

  let body: { community_id?: string; cutoff_date?: string } = {};
  try {
    const parsed = (await request.json()) as unknown;
    if (parsed && typeof parsed === 'object') body = parsed as typeof body;
  } catch {
    // El cuerpo es opcional.
  }

  let cutoff: string;
  try {
    cutoff =
      typeof body.cutoff_date === 'string' && body.cutoff_date.trim() !== ''
        ? assertIsoDate(body.cutoff_date.trim(), 'cutoff_date')
        : todayInPanama();
  } catch (error) {
    return errorResponse(error);
  }

  const supabase = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let query = supabase
    .from('communities')
    .select('id, name, late_fee_bps')
    .in('status', ['trial', 'active']);
  if (body.community_id) query = query.eq('id', body.community_id);
  const { data: communities, error } = await query;
  if (error) return errorResponse(error);

  const results: Array<Record<string, unknown>> = [];
  for (const community of (communities ?? []) as CommunityRow[]) {
    if (Number(community.late_fee_bps) <= 0) {
      results.push({ community_id: community.id, name: community.name, skipped: 'sin mora configurada' });
      continue;
    }
    const { data, error: rpcError } = await supabase.rpc('run_late_fees', {
      p_community_id: community.id,
      p_cutoff_date: cutoff,
      p_idempotency_key: `cron:${cutoff}`,
    });
    if (rpcError) {
      results.push({ community_id: community.id, name: community.name, error: rpcError.message });
      continue;
    }
    results.push({ community_id: community.id, name: community.name, ...(data as Record<string, unknown>) });
  }

  const requestId = request.headers.get('x-request-id') ?? 'cron';
  return jsonOk({ cutoff_date: cutoff, results }, requestId);
}
