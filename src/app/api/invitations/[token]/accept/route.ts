import {
  apiError,
  errorResponse,
  jsonOk,
  readJsonBody,
  requireApiContext,
} from '@/lib/api/http';
import { isInvitationTokenFormat } from '@/modules/communities/members';

type RouteParams = { params: Promise<{ token: string }> };

/** POST /api/invitations/:token/accept — acepta la invitación para el usuario en sesión. */
export async function POST(request: Request, { params }: RouteParams) {
  const { token } = await params;
  const auth = await requireApiContext(request, 'api.invitations.accept');
  if (!auth.ok) return auth.response;
  const { supabase, requestId, log } = auth.ctx;

  if (!isInvitationTokenFormat(token)) {
    return apiError(404, 'NOT_FOUND', 'Invitación no encontrada');
  }

  const body = await readJsonBody<{ accept_terms?: boolean; full_name?: string }>(request);
  if (!body.ok) return body.response;
  if (body.data.accept_terms !== true) {
    return apiError(422, 'DOMAIN_RULE', 'Debes aceptar los términos y la política de privacidad');
  }

  const { data, error } = await supabase.rpc('accept_invitation', {
    p_token: token,
    p_full_name: body.data.full_name ?? null,
    p_accept_terms: true,
  });
  if (error) {
    log.warn({ err: error.message }, 'accept_invitation failed');
    return errorResponse(error);
  }

  return jsonOk(data as Record<string, unknown>, requestId);
}
