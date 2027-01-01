import { getCommunityMembership } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';

type RouteParams = { params: Promise<{ id: string; amenityId: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WRITE_ROLES = ['org_admin', 'admin', 'staff'];

/** PATCH /api/communities/:id/amenities/:amenityId — reglas y tarifa del área (US8 / FR-044). */
export async function PATCH(request: Request, { params }: RouteParams) {
  const { id, amenityId } = await params;
  const auth = await requireApiContext(request, 'api.amenities.update');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;
  if (!UUID_RE.test(id) || !UUID_RE.test(amenityId)) {
    return apiError(404, 'NOT_FOUND', 'Área común no encontrada');
  }
  const membership = await getCommunityMembership(supabase, user.id, id);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!WRITE_ROLES.includes(membership.role)) {
    return apiError(403, 'FORBIDDEN', 'Solo administración o staff pueden editar áreas comunes');
  }

  const body = await readJsonBody<{
    name?: string;
    fee_cents?: number;
    advance_hours?: number;
    cancellation_hours?: number;
    max_hours?: number;
    refund_policy?: string;
    refund_pct_bps?: number;
    capacity?: number;
    open_hour?: number;
    close_hour?: number;
  }>(request);
  if (!body.ok) return body.response;

  const update: Record<string, unknown> = {};
  const intField = (key: string, value: unknown, min: number, max: number): string | null => {
    if (value === undefined) return null;
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
      return `${key} debe ser un entero entre ${min} y ${max}`;
    }
    update[key] = parsed;
    return null;
  };
  const errors = [
    intField('fee_cents', body.data.fee_cents, 0, 100_000_000),
    intField('advance_hours', body.data.advance_hours, 0, 720),
    intField('cancellation_hours', body.data.cancellation_hours, 0, 720),
    intField('max_hours', body.data.max_hours, 1, 12),
    intField('refund_pct_bps', body.data.refund_pct_bps, 0, 10_000),
    intField('capacity', body.data.capacity, 1, 5000),
    intField('open_hour', body.data.open_hour, 0, 23),
    intField('close_hour', body.data.close_hour, 1, 24),
  ].filter(Boolean);
  if (errors.length > 0) return apiError(400, 'VALIDATION_ERROR', errors[0] as string);
  if (body.data.refund_policy !== undefined) {
    if (!['credit', 'none'].includes(body.data.refund_policy)) {
      return apiError(400, 'VALIDATION_ERROR', 'refund_policy inválida (credit|none)');
    }
    update.refund_policy = body.data.refund_policy;
  }
  if (typeof body.data.name === 'string' && body.data.name.trim().length >= 2) {
    update.name = body.data.name.trim().slice(0, 80);
  }
  if (Object.keys(update).length === 0) {
    return apiError(400, 'VALIDATION_ERROR', 'Nada que actualizar');
  }

  const { data, error } = await supabase
    .from('amenities')
    .update(update)
    .eq('id', amenityId)
    .eq('community_id', id)
    .select('id, name, capacity, fee_cents, open_hour, close_hour, advance_hours, cancellation_hours, max_hours, refund_policy, refund_pct_bps')
    .maybeSingle();
  if (error) return errorResponse(error);
  if (!data) return apiError(404, 'NOT_FOUND', 'Área común no encontrada');
  return jsonOk({ amenity: data }, requestId);
}
