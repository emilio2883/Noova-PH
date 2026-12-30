import { getCommunityMembership } from '@/lib/api/community-access';
import {
  apiError,
  errorResponse,
  jsonOk,
  readJsonBody,
  requireApiContext,
} from '@/lib/api/http';
import {
  createInvitationToken,
  hashInvitationToken,
  invitationExpiresAt,
  isAdminRole,
  validateInvitationInput,
} from '@/modules/communities/members';

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/communities/:id/invitations — crea una invitación de un solo uso. */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.invitations.create');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId, log } = auth.ctx;

  const membership = await getCommunityMembership(supabase, user.id, id);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!isAdminRole(membership.role)) {
    return apiError(403, 'FORBIDDEN', 'Tu rol no permite invitar personas');
  }

  const body = await readJsonBody<Record<string, unknown>>(request);
  if (!body.ok) return body.response;

  try {
    const invitation = validateInvitationInput({
      email: (body.data.email as string | null | undefined) ?? null,
      phone: (body.data.phone as string | null | undefined) ?? null,
      role: String(body.data.role ?? ''),
      unitId: (body.data.unit_id as string | null | undefined) ?? null,
    });

    if (invitation.unitId) {
      const { data: unit } = await supabase
        .from('units')
        .select('id')
        .eq('id', invitation.unitId)
        .eq('community_id', id)
        .maybeSingle();
      if (!unit) return apiError(422, 'DOMAIN_RULE', 'La unidad no pertenece a esta comunidad');
    }

    const token = createInvitationToken();
    const expiresAt = invitationExpiresAt();

    const { data, error } = await supabase
      .from('invitations')
      .insert({
        community_id: id,
        email: invitation.email,
        phone_e164: invitation.phone,
        role: invitation.role,
        unit_id: invitation.unitId,
        token_hash: hashInvitationToken(token),
        expires_at: expiresAt,
        created_by: membership.personId,
      })
      .select('id, role, email, phone_e164, unit_id, expires_at')
      .single();
    if (error) {
      log.warn({ err: error.message, community_id: id }, 'invitation insert failed');
      return errorResponse(error);
    }

    const origin = (process.env.APP_URL ?? new URL(request.url).origin).replace(/\/$/, '');
    return jsonOk(
      {
        invitation: data,
        token,
        url: `${origin}/aceptar-invitacion/${token}`,
      },
      requestId,
      201,
    );
  } catch (error) {
    return errorResponse(error);
  }
}
