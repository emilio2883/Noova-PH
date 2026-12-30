import {
  errorResponse,
  jsonOk,
  readJsonBody,
  requireApiContext,
} from '@/lib/api/http';
import { validateCommunityConfig } from '@/modules/communities/communities';

function toNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? Number.NaN : parsed;
}

/** POST /api/communities — crea una PH con su organización y membresía org_admin. */
export async function POST(request: Request) {
  const auth = await requireApiContext(request, 'api.communities.create');
  if (!auth.ok) return auth.response;
  const { supabase, requestId, log } = auth.ctx;

  const body = await readJsonBody<Record<string, unknown>>(request);
  if (!body.ok) return body.response;

  try {
    const config = validateCommunityConfig({
      name: String(body.data.name ?? ''),
      province: (body.data.province as string | undefined) ?? null,
      currency: (body.data.currency as string | undefined) ?? null,
      dueDay: toNumber(body.data.due_day ?? body.data.dueDay),
      lateFeeBps: toNumber(body.data.late_fee_bps ?? body.data.lateFeeBps),
      reserveRateBps: toNumber(body.data.reserve_rate_bps ?? body.data.reserveRateBps),
    });

    const { data, error } = await supabase.rpc('create_community_for_current_user', {
      p_name: config.name,
      p_contact_name: (body.data.contact_name as string | undefined) ?? null,
      p_province: config.province,
      p_currency: config.currency,
      p_due_day: config.dueDay,
      p_late_fee_bps: config.lateFeeBps,
      p_reserve_rate_bps: config.reserveRateBps,
    });
    if (error) {
      log.warn({ err: error.message }, 'create_community_for_current_user failed');
      return errorResponse(error);
    }

    return jsonOk({ community_id: data as string, name: config.name }, requestId, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
