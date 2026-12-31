import { getCommunityRole } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';
import {
  allocateManualCharge,
  validateManualChargeInput,
} from '@/modules/billing/billing';
import { assertIsoDate, todayInPanama } from '@/modules/billing/late-fees';
import { isAdminRole } from '@/modules/communities/members';

type RouteParams = { params: Promise<{ id: string }> };

type UnitRow = { id: string; coefficient_bps: number };

/**
 * POST /api/communities/:id/charges — cargo manual (extraordinaria, multa,
 * servicio u otro). Con `unit_id` va a una unidad; sin él se reparte por coeficiente.
 */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.charges.create');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const role = await getCommunityRole(supabase, user.id, id);
  if (!role) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!isAdminRole(role)) return apiError(403, 'FORBIDDEN', 'Tu rol no permite crear cargos');

  const body = await readJsonBody<Record<string, unknown>>(request);
  if (!body.ok) return body.response;

  try {
    const charge = validateManualChargeInput({
      kind: String(body.data.kind ?? ''),
      description: String(body.data.description ?? ''),
      amountCents: Number(body.data.amount_cents),
      unitId: (body.data.unit_id as string | null | undefined) ?? null,
    });
    const dueDate =
      typeof body.data.due_date === 'string' && body.data.due_date.trim() !== ''
        ? assertIsoDate(body.data.due_date.trim(), 'due_date')
        : todayInPanama();

    let lines: Array<{ unit_id: string; amount_cents: number }>;
    if (charge.unitId) {
      const { data: unit } = await supabase
        .from('units')
        .select('id')
        .eq('id', charge.unitId)
        .eq('community_id', id)
        .maybeSingle();
      if (!unit) return apiError(422, 'DOMAIN_RULE', 'La unidad no pertenece a esta comunidad');
      lines = [{ unit_id: charge.unitId, amount_cents: charge.amountCents }];
    } else {
      const { data: unitRows, error: unitsError } = await supabase
        .from('units')
        .select('id, coefficient_bps')
        .eq('community_id', id)
        .eq('status', 'active');
      if (unitsError) return errorResponse(unitsError);
      const units = ((unitRows ?? []) as UnitRow[]).map((unit) => ({
        id: unit.id,
        coefficientBps: Number(unit.coefficient_bps),
      }));
      lines = allocateManualCharge(charge.amountCents, units).map((line) => ({
        unit_id: line.unitId,
        amount_cents: line.amountCents,
      }));
    }

    const { data, error } = await supabase.rpc('create_manual_charges', {
      p_community_id: id,
      p_kind: charge.kind,
      p_description: charge.description,
      p_due_date: dueDate,
      p_total_cents: charge.amountCents,
      p_lines: lines,
    });
    if (error) return errorResponse(error);
    return jsonOk({ charge: data }, requestId, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
