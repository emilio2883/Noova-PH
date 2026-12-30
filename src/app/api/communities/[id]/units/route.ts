import { getCommunityRole } from '@/lib/api/community-access';
import {
  apiError,
  errorResponse,
  jsonOk,
  readJsonBody,
  requireApiContext,
} from '@/lib/api/http';
import {
  canAddCoefficient,
  coefficientSummary,
  validateUnitInput,
} from '@/modules/communities/communities';
import { isAdminRole } from '@/modules/communities/members';

type RouteParams = { params: Promise<{ id: string }> };

type UnitRow = {
  id: string;
  code: string;
  tower_id: string | null;
  floor: number | null;
  area_m2: number | string | null;
  coefficient_bps: number;
  status: string;
  towers: { name: string } | null;
};

/** GET /api/communities/:id/units — unidades visibles + resumen de coeficientes. */
export async function GET(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.units.list');
  if (!auth.ok) return auth.response;
  const { supabase, requestId } = auth.ctx;

  const [unitsResult, towersResult, communityResult] = await Promise.all([
    supabase
      .from('units')
      .select('id, code, tower_id, floor, area_m2, coefficient_bps, status, towers(name)')
      .eq('community_id', id)
      .order('code'),
    supabase.from('towers').select('id, name, sort_order').eq('community_id', id).order('sort_order'),
    supabase.from('communities').select('id').eq('id', id).maybeSingle(),
  ]);
  if (!communityResult.data && !communityResult.error) {
    return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  }
  if (unitsResult.error) return errorResponse(unitsResult.error);
  if (towersResult.error) return errorResponse(towersResult.error);

  const units = ((unitsResult.data ?? []) as unknown as UnitRow[]).map((unit) => ({
    id: unit.id,
    code: unit.code,
    tower_id: unit.tower_id,
    tower_name: unit.towers?.name ?? null,
    floor: unit.floor,
    area_m2: unit.area_m2 === null ? null : Number(unit.area_m2),
    coefficient_bps: unit.coefficient_bps,
    status: unit.status,
  }));
  const allVisible = units;
  return jsonOk(
    {
      units,
      towers: towersResult.data ?? [],
      summary: coefficientSummary(
        allVisible.map((unit) => ({ coefficientBps: unit.coefficient_bps })),
      ),
    },
    requestId,
  );
}

/** POST /api/communities/:id/units — crea una unidad (no permite exceder 100 %). */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.units.create');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const role = await getCommunityRole(supabase, user.id, id);
  if (!role) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!isAdminRole(role)) return apiError(403, 'FORBIDDEN', 'Tu rol no permite crear unidades');

  const body = await readJsonBody<Record<string, unknown>>(request);
  if (!body.ok) return body.response;

  try {
    const unit = validateUnitInput({
      code: String(body.data.code ?? ''),
      towerId: (body.data.tower_id as string | null | undefined) ?? null,
      floor: body.data.floor === undefined || body.data.floor === null ? null : Number(body.data.floor),
      areaM2:
        body.data.area_m2 === undefined || body.data.area_m2 === null || body.data.area_m2 === ''
          ? null
          : Number(body.data.area_m2),
      coefficientBps: Number(body.data.coefficient_bps ?? Number.NaN),
    });

    if (unit.towerId) {
      const { data: tower } = await supabase
        .from('towers')
        .select('id')
        .eq('id', unit.towerId)
        .eq('community_id', id)
        .maybeSingle();
      if (!tower) return apiError(422, 'DOMAIN_RULE', 'La torre no pertenece a esta comunidad');
    }

    const { data: currentUnits, error: listError } = await supabase
      .from('units')
      .select('coefficient_bps')
      .eq('community_id', id);
    if (listError) return errorResponse(listError);
    const currentSum = ((currentUnits ?? []) as Array<{ coefficient_bps: number }>).reduce(
      (sum, row) => sum + row.coefficient_bps,
      0,
    );
    if (!canAddCoefficient(currentSum, unit.coefficientBps)) {
      return apiError(
        422,
        'DOMAIN_RULE',
        `Los coeficientes no pueden superar 100 % (suma actual ${currentSum} bps + ${unit.coefficientBps} bps)`,
      );
    }

    const { data, error } = await supabase
      .from('units')
      .insert({
        community_id: id,
        tower_id: unit.towerId,
        code: unit.code,
        floor: unit.floor,
        area_m2: unit.areaM2,
        coefficient_bps: unit.coefficientBps,
      })
      .select('id, code, tower_id, floor, area_m2, coefficient_bps, status')
      .single();
    if (error) return errorResponse(error);
    return jsonOk({ unit: data, summary: coefficientSummary([{ coefficientBps: currentSum + unit.coefficientBps }]) }, requestId, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
