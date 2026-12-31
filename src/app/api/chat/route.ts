import { getCommunityMembership } from '@/lib/api/community-access';
import {
  apiError,
  errorResponse,
  jsonOk,
  publicOrigin,
  readJsonBody,
  requireApiContext,
} from '@/lib/api/http';
import { handleChatInbound } from '@/lib/agents/chat';
import { createServiceClient } from '@/lib/payments/supabase-admin';
import { STAFF_ROLES, type AgentRole } from '@/modules/agents/policies';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/chat — asistente de residentes (PWA) y copiloto del administrador
 * (US5/US6, T053/T054). Body: { community_id, message, conversation_id? }.
 */
export async function POST(request: Request) {
  const auth = await requireApiContext(request, 'api.chat');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const body = await readJsonBody<{
    community_id?: string;
    message?: string;
    conversation_id?: string | null;
  }>(request);
  if (!body.ok) return body.response;

  const communityId = String(body.data.community_id ?? '').trim();
  const message = String(body.data.message ?? '').trim();
  if (!UUID_RE.test(communityId)) {
    return apiError(400, 'VALIDATION_ERROR', 'community_id inválido');
  }
  if (message.length === 0 || message.length > 2000) {
    return apiError(400, 'VALIDATION_ERROR', 'El mensaje debe tener entre 1 y 2000 caracteres');
  }

  const membership = await getCommunityMembership(supabase, user.id, communityId);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');

  const service = createServiceClient();
  if (!service) {
    return apiError(503, 'UNAVAILABLE', 'Falta configurar SUPABASE_SERVICE_ROLE_KEY');
  }

  try {
    const staff = STAFF_ROLES.includes(membership.role as AgentRole);
    const channel = staff ? 'admin_web' : 'pwa';
    let conversationId = typeof body.data.conversation_id === 'string' ? body.data.conversation_id.trim() : '';

    if (conversationId) {
      if (!UUID_RE.test(conversationId)) {
        return apiError(400, 'VALIDATION_ERROR', 'conversation_id inválido');
      }
      const existing = await service
        .from('conversations')
        .select('id, person_id')
        .eq('id', conversationId)
        .eq('community_id', communityId)
        .maybeSingle();
      const row = existing.data as { id: string; person_id: string | null } | null;
      if (!row || row.person_id !== membership.personId) {
        return apiError(404, 'NOT_FOUND', 'Conversación no encontrada');
      }
    } else {
      const inserted = await service
        .from('conversations')
        .insert({
          community_id: communityId,
          channel,
          person_id: membership.personId,
          verified_at: new Date().toISOString(),
          status: 'open',
        })
        .select('id')
        .single();
      if (inserted.error) return errorResponse(inserted.error);
      conversationId = (inserted.data as { id: string }).id;
    }

    const result = await handleChatInbound({
      service,
      communityId,
      conversationId,
      personId: membership.personId,
      role: membership.role,
      verified: true,
      text: message,
      channel,
      appUrl: publicOrigin(request),
      requestId,
    });
    return jsonOk(
      {
        reply: result.reply,
        conversation_id: conversationId,
        pending_approvals: result.pendingApprovals,
        handoff: result.handoff,
        degraded: result.degraded,
      },
      requestId,
    );
  } catch (error) {
    return errorResponse(error);
  }
}
