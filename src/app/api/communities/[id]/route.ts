import { getCommunityRole } from '@/lib/api/community-access';
import {
  apiError,
  errorResponse,
  jsonOk,
  readJsonBody,
  requireApiContext,
} from '@/lib/api/http';
import { DomainValidationError } from '@/lib/errors';
import { validateCommunityConfig } from '@/modules/communities/communities';
import { isAdminRole } from '@/modules/communities/members';
import { isSaasPlan } from '@/modules/saas/plans';

type RouteParams = { params: Promise<{ id: string }> };

const SELECT_FIELDS =
  'id, name, legal_name, ruc, province, currency, timezone, due_day, late_fee_bps, reserve_rate_bps, status, trial_ends_at, fee_payer_default, plan';

/** GET /api/communities/:id — detalle para miembros; 404 si no pertenece a la PH. */
export async function GET(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.communities.get');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const { data, error } = await supabase
    .from('communities')
    .select(SELECT_FIELDS)
    .eq('id', id)
    .maybeSingle();
  if (error) return errorResponse(error);
  if (!data) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');

  const role = await getCommunityRole(supabase, user.id, id);
  if (!role) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');

  return jsonOk({ community: data, role }, requestId);
}

/** PATCH /api/communities/:id — actualiza configuración (solo admin/staff). */
export async function PATCH(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.communities.update');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const role = await getCommunityRole(supabase, user.id, id);
  if (!role) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!isAdminRole(role)) return apiError(403, 'FORBIDDEN', 'Tu rol no permite editar la comunidad');

  const body = await readJsonBody<Record<string, unknown>>(request);
  if (!body.ok) return body.response;

  const { data: current, error: currentError } = await supabase
    .from('communities')
    .select(SELECT_FIELDS)
    .eq('id', id)
    .maybeSingle();
  if (currentError) return errorResponse(currentError);
  if (!current) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');

  const existing = current as {
    name: string;
    legal_name: string | null;
    ruc: string | null;
    province: string | null;
    currency: string;
    due_day: number;
    late_fee_bps: number;
    reserve_rate_bps: number;
    fee_payer_default: string;
    plan: string;
  };

  try {
    const pick = <T>(value: unknown, fallback: T): T =>
      value === undefined ? fallback : (value as T);
    const config = validateCommunityConfig({
      name: pick(body.data.name, existing.name),
      legalName: pick(body.data.legal_name, existing.legal_name),
      ruc: pick(body.data.ruc, existing.ruc),
      province: pick(body.data.province, existing.province),
      currency: pick(body.data.currency, existing.currency),
      dueDay: body.data.due_day === undefined ? existing.due_day : Number(body.data.due_day),
      lateFeeBps:
        body.data.late_fee_bps === undefined ? existing.late_fee_bps : Number(body.data.late_fee_bps),
      reserveRateBps:
        body.data.reserve_rate_bps === undefined
          ? existing.reserve_rate_bps
          : Number(body.data.reserve_rate_bps),
    });

    const feePayerDefault =
      body.data.fee_payer_default === undefined
        ? existing.fee_payer_default
        : String(body.data.fee_payer_default);
    if (feePayerDefault !== 'community' && feePayerDefault !== 'resident') {
      throw new DomainValidationError('fee_payer_default', 'fee_payer_default debe ser community o resident');
    }
    const plan = body.data.plan === undefined ? existing.plan : String(body.data.plan);
    if (!isSaasPlan(plan)) {
      throw new DomainValidationError('plan', 'plan inválido (free, pro o volume)');
    }

    const { data: updated, error } = await supabase
      .from('communities')
      .update({
        name: config.name,
        legal_name: config.legalName,
        ruc: config.ruc,
        province: config.province,
        currency: config.currency,
        due_day: config.dueDay,
        late_fee_bps: config.lateFeeBps,
        reserve_rate_bps: config.reserveRateBps,
        fee_payer_default: feePayerDefault,
        plan,
      })
      .eq('id', id)
      .select(SELECT_FIELDS)
      .maybeSingle();
    if (error) return errorResponse(error);
    if (!updated) return apiError(403, 'FORBIDDEN', 'No tienes permiso para editar esta comunidad');

    return jsonOk({ community: updated }, requestId);
  } catch (error) {
    return errorResponse(error);
  }
}
