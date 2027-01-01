import { getCommunityMembership } from '@/lib/api/community-access';
import { apiError, errorResponse, readJsonBody, requireApiContext } from '@/lib/api/http';
import { writeAgentAudit } from '@/lib/agents/audit';
import { createServiceClient } from '@/lib/payments/supabase-admin';
import { renderConvocationPdf } from '@/lib/pdf/convocation-pdf';
import { isAdminRole } from '@/modules/communities/members';
import {
  buildConvocationText,
  computeConvocation,
  validateConvocation,
  type ConvocationInput,
} from '@/modules/assembly/convocation';

type RouteParams = { params: Promise<{ id: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/communities/:id/assemblies/convocation — genera el PDF de la
 * convocatoria a asamblea (anticipación 10–20 días, Ley 284 de 2022) y lo
 * registra en la auditoría. Solo administración.
 */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.assemblies.convocation');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;
  if (!UUID_RE.test(id)) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');

  const membership = await getCommunityMembership(supabase, user.id, id);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!isAdminRole(membership.role)) {
    return apiError(403, 'FORBIDDEN', 'Solo administración puede emitir convocatorias');
  }

  const body = await readJsonBody<{
    assembly_date?: string;
    assembly_time?: string;
    notice_days?: number;
    location?: string;
    agenda?: string[];
  }>(request);
  if (!body.ok) return body.response;

  const community = await supabase.from('communities').select('name').eq('id', id).maybeSingle();
  if (!community.data) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');

  const input: ConvocationInput = {
    communityName: (community.data as { name: string }).name,
    assemblyDate: String(body.data.assembly_date ?? '').trim(),
    assemblyTime: String(body.data.assembly_time ?? '').trim(),
    noticeDays: Number(body.data.notice_days),
    location: String(body.data.location ?? '').trim(),
    agenda: Array.isArray(body.data.agenda) ? body.data.agenda.map((item) => String(item)) : [],
  };
  const errors = validateConvocation(input);
  if (errors.length > 0) {
    return apiError(400, 'VALIDATION_ERROR', errors.join('; '), { errors });
  }

  try {
    const computed = computeConvocation(input);
    const text = buildConvocationText(input, computed);
    const pdf = await renderConvocationPdf({ communityName: input.communityName, text });

    const service = createServiceClient();
    if (service) {
      await writeAgentAudit(service, {
        communityId: id,
        actorType: 'user',
        actorId: membership.personId ?? user.id,
        action: 'assembly.convocation_issued',
        entityType: 'community',
        entityId: id,
        after: {
          assembly_date: input.assemblyDate,
          assembly_time: input.assemblyTime,
          notice_days: input.noticeDays,
          call_date: computed.callDate,
        },
        requestId,
      });
    }

    return new Response(new Uint8Array(pdf), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="convocatoria-${input.assemblyDate}.pdf"`,
        'Cache-Control': 'no-store',
        'x-request-id': requestId,
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
