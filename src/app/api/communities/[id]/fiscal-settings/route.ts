import { getCommunityMembership } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';
import { isValidRuc } from '@/modules/fiscal/fiscal';

type RouteParams = { params: Promise<{ id: string }> };

const ADMIN_ROLES = ['org_admin', 'admin'];

/** PUT /api/communities/:id/fiscal-settings — configura RUC/razón social/ITBMS (US10). */
export async function PUT(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.fiscal.settings');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const membership = await getCommunityMembership(supabase, user.id, id);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!ADMIN_ROLES.includes(membership.role)) {
    return apiError(403, 'FORBIDDEN', 'Solo administración puede configurar la facturación fiscal');
  }
  const body = await readJsonBody<{
    ruc?: string;
    legal_name?: string;
    itbms_bps?: number;
    enabled?: boolean;
  }>(request);
  if (!body.ok) return body.response;

  const ruc = String(body.data.ruc ?? '').trim();
  const legalName = String(body.data.legal_name ?? '').trim();
  const itbmsBps = Number(body.data.itbms_bps ?? 0);
  const enabled = Boolean(body.data.enabled);
  if (ruc.length > 30) return apiError(400, 'VALIDATION_ERROR', 'RUC demasiado largo');
  if (legalName.length > 160) return apiError(400, 'VALIDATION_ERROR', 'Razón social demasiado larga');
  if (!Number.isInteger(itbmsBps) || itbmsBps < 0 || itbmsBps > 2000) {
    return apiError(400, 'VALIDATION_ERROR', 'ITBMS inválido (0–2000 bps)');
  }
  if (enabled && !isValidRuc(ruc)) {
    return apiError(400, 'VALIDATION_ERROR', 'Para activar la facturación el RUC debe ser válido (ej. 8-123-456)');
  }
  if (enabled && legalName.length < 2) {
    return apiError(400, 'VALIDATION_ERROR', 'Para activar la facturación indica la razón social');
  }

  const { data, error } = await supabase
    .from('fiscal_settings')
    .upsert(
      {
        community_id: id,
        ruc,
        legal_name: legalName,
        itbms_bps: itbmsBps,
        enabled,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'community_id' },
    )
    .select('community_id, ruc, legal_name, itbms_bps, enabled, pac_provider')
    .single();
  if (error) return errorResponse(error);
  return jsonOk({ settings: data }, requestId);
}
