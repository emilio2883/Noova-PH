import { getCommunityMembership } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';
import { isAdminRole } from '@/modules/communities/members';
import { validateVehicle } from '@/modules/communities/vehicles';

type RouteParams = { params: Promise<{ id: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** GET /api/communities/:id/vehicles — vehículos y estacionamientos (FR-011). */
export async function GET(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.vehicles.list');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;
  if (!UUID_RE.test(id)) return apiError(400, 'VALIDATION_ERROR', 'Comunidad inválida');
  const membership = await getCommunityMembership(supabase, user.id, id);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');

  const { data, error } = await supabase
    .from('vehicles')
    .select('id, unit_id, plate, kind, color, brand, model, parking_spot, notes, created_at, units(code)')
    .eq('community_id', id)
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) return errorResponse(error);
  return jsonOk({ vehicles: data ?? [] }, requestId);
}

/** POST /api/communities/:id/vehicles — registra un vehículo (staff/admin). */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.vehicles.create');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;
  if (!UUID_RE.test(id)) return apiError(400, 'VALIDATION_ERROR', 'Comunidad inválida');
  const membership = await getCommunityMembership(supabase, user.id, id);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!isAdminRole(membership.role)) {
    return apiError(403, 'FORBIDDEN', 'Solo administración o staff pueden registrar vehículos');
  }

  const body = await readJsonBody<{
    unit_id?: string | null;
    plate?: string;
    kind?: string;
    color?: string;
    brand?: string;
    model?: string;
    parking_spot?: string;
    notes?: string;
  }>(request);
  if (!body.ok) return body.response;
  try {
    const vehicle = validateVehicle({
      plate: String(body.data.plate ?? ''),
      kind: body.data.kind ?? null,
      color: body.data.color ?? null,
      brand: body.data.brand ?? null,
      model: body.data.model ?? null,
      parkingSpot: body.data.parking_spot ?? null,
      notes: body.data.notes ?? null,
    });
    const unitId =
      typeof body.data.unit_id === 'string' && UUID_RE.test(body.data.unit_id) ? body.data.unit_id : null;
    const { data, error } = await supabase
      .from('vehicles')
      .insert({
        community_id: id,
        unit_id: unitId,
        plate: vehicle.plate,
        kind: vehicle.kind,
        color: vehicle.color,
        brand: vehicle.brand,
        model: vehicle.model,
        parking_spot: vehicle.parkingSpot,
        notes: vehicle.notes,
        created_by_person_id: membership.personId,
      })
      .select('id, unit_id, plate, kind, color, brand, model, parking_spot, notes, units(code)')
      .single();
    if (error) return errorResponse(error);
    return jsonOk({ vehicle: data }, requestId, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
