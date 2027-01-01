import { getCommunityMembership } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';
import { writeAgentAudit } from '@/lib/agents/audit';
import { createServiceClient } from '@/lib/payments/supabase-admin';
import { isAdminRole } from '@/modules/communities/members';

type RouteParams = { params: Promise<{ id: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/payments/:id/chargeback — registra un contracargo (FR-033):
 * revierte el pago con asiento de reversión (`refund_payment`) y audita
 * `payment.chargeback` con el motivo y la referencia del banco.
 */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.payments.chargeback');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;
  if (!UUID_RE.test(id)) return apiError(404, 'NOT_FOUND', 'Pago no encontrado');

  const lookup = await supabase
    .from('payments')
    .select('id, community_id, status, amount_cents')
    .eq('id', id)
    .maybeSingle();
  if (lookup.error) return errorResponse(lookup.error);
  const payment = lookup.data as { id: string; community_id: string; status: string } | null;
  if (!payment) return apiError(404, 'NOT_FOUND', 'Pago no encontrado');

  const membership = await getCommunityMembership(supabase, user.id, payment.community_id);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Pago no encontrado');
  if (!isAdminRole(membership.role)) {
    return apiError(403, 'FORBIDDEN', 'Solo administración puede registrar contracargos');
  }

  const body = await readJsonBody<{ reason?: string; reference?: string }>(request);
  if (!body.ok) return body.response;
  const reason = String(body.data.reason ?? '').trim().slice(0, 200) || 'Contracargo del banco';
  const reference = String(body.data.reference ?? '').trim().slice(0, 60) || `chargeback-${id.slice(0, 8)}`;

  try {
    const refunded = await supabase.rpc('refund_payment', {
      p_payment_id: id,
      p_reason: `Contracargo: ${reason}`,
      p_refund_ref: reference,
    });
    if (refunded.error) return errorResponse(refunded.error);

    const service = createServiceClient();
    if (service) {
      await writeAgentAudit(service, {
        communityId: payment.community_id,
        actorType: 'user',
        actorId: membership.personId ?? user.id,
        action: 'payment.chargeback',
        entityType: 'payment',
        entityId: id,
        after: { reason, reference },
        requestId,
      });
    }
    return jsonOk({ chargeback: refunded.data }, requestId);
  } catch (error) {
    return errorResponse(error);
  }
}
