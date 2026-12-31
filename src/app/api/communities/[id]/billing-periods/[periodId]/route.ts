import { getCommunityRole } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, requireApiContext } from '@/lib/api/http';

type RouteParams = { params: Promise<{ id: string; periodId: string }> };

type ChargeDetailRow = {
  id: string;
  folio: string;
  unit_id: string;
  kind: string;
  description: string;
  amount_cents: number | string;
  due_date: string;
  status: string;
  units: { code: string } | null;
  charge_items: Array<{ concept: string; kind: string; amount_cents: number | string }>;
};

/** GET /api/communities/:id/billing-periods/:periodId — resumen y cargos del período. */
export async function GET(request: Request, { params }: RouteParams) {
  const { id, periodId } = await params;
  const auth = await requireApiContext(request, 'api.billing.periods.get');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const role = await getCommunityRole(supabase, user.id, id);
  if (!role) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');

  const { data: periodRow, error: periodError } = await supabase
    .from('billing_periods')
    .select('id, period, status, due_date, issued_at, closed_at, created_at')
    .eq('id', periodId)
    .eq('community_id', id)
    .maybeSingle();
  if (periodError) return errorResponse(periodError);
  if (!periodRow) return apiError(404, 'NOT_FOUND', 'Período no encontrado');

  const { data: chargesRows, error: chargesError } = await supabase
    .from('charges')
    .select(
      'id, folio, unit_id, kind, description, amount_cents, due_date, status, units(code), charge_items(concept, kind, amount_cents)',
    )
    .eq('community_id', id)
    .eq('period_id', periodId)
    .order('folio');
  if (chargesError) return errorResponse(chargesError);

  const period = periodRow as { period: string };
  const charges = ((chargesRows ?? []) as unknown as ChargeDetailRow[]).map((row) => ({
    id: row.id,
    folio: row.folio,
    unit_id: row.unit_id,
    unit_code: row.units?.code ?? null,
    kind: row.kind,
    description: row.description,
    amount_cents: Number(row.amount_cents),
    due_date: row.due_date,
    status: row.status,
    items: (row.charge_items ?? []).map((item) => ({
      concept: item.concept,
      kind: item.kind,
      amount_cents: Number(item.amount_cents),
    })),
  }));

  return jsonOk({ period: { ...periodRow, period: period.period.trim() }, charges }, requestId);
}
