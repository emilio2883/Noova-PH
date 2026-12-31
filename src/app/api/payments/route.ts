import { apiError, errorResponse, jsonOk, requireApiContext } from '@/lib/api/http';

/** GET /api/payments?community_id=&status=&method=&unit_id=&from=&to= — lista filtrable (RLS). */
export async function GET(request: Request) {
  const auth = await requireApiContext(request, 'api.payments.list');
  if (!auth.ok) return auth.response;
  const { supabase, requestId } = auth.ctx;

  const params = new URL(request.url).searchParams;
  const communityId = params.get('community_id');
  if (!communityId) return apiError(422, 'VALIDATION_ERROR', 'community_id es obligatorio');

  let query = supabase
    .from('payments')
    .select('id, unit_id, intent_id, provider, method, amount_cents, fee_cents, net_cents, charge_cents, currency, status, paid_at, credit_cents, receipt_folio, provider_ref, units(code), receipts(id, folio)')
    .eq('community_id', communityId)
    .order('paid_at', { ascending: false })
    .limit(100);

  const status = params.get('status');
  if (status) query = query.eq('status', status);
  const method = params.get('method');
  if (method) query = query.eq('method', method);
  const unitId = params.get('unit_id');
  if (unitId) query = query.eq('unit_id', unitId);
  const from = params.get('from');
  if (from) query = query.gte('paid_at', `${from}T00:00:00-05:00`);
  const to = params.get('to');
  if (to) query = query.lte('paid_at', `${to}T23:59:59-05:00`);

  const { data, error } = await query;
  if (error) return errorResponse(error);
  return jsonOk({ payments: data ?? [] }, requestId);
}
