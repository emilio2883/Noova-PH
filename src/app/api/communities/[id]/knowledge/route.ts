import { getCommunityMembership } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';
import { writeAgentAudit } from '@/lib/agents/audit';
import { ingestKnowledgeDocument } from '@/lib/agents/knowledge';
import { createServiceClient } from '@/lib/payments/supabase-admin';

type RouteParams = { params: Promise<{ id: string }> };

const READ_ROLES = ['org_admin', 'admin', 'staff', 'board_member'];
const WRITE_ROLES = ['org_admin', 'admin', 'staff'];

/** GET /api/communities/:id/knowledge — documentos de la PH (RAG). */
export async function GET(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.knowledge.list');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const membership = await getCommunityMembership(supabase, user.id, id);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!READ_ROLES.includes(membership.role)) {
    return apiError(403, 'FORBIDDEN', 'Solo administración, staff o junta pueden ver los documentos');
  }

  const { data, error } = await supabase
    .from('knowledge_documents')
    .select('id, title, version, page_count, created_at')
    .eq('community_id', id)
    .order('created_at', { ascending: false });
  if (error) return errorResponse(error);
  return jsonOk({ documents: data ?? [] }, requestId);
}

/**
 * POST /api/communities/:id/knowledge — ingesta un documento de texto de la PH
 * (reglamento, manual, acuerdo): trocea, embebe y guarda con pgvector.
 * Body: { title, version?, text }.
 */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.knowledge.ingest');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const membership = await getCommunityMembership(supabase, user.id, id);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!WRITE_ROLES.includes(membership.role)) {
    return apiError(403, 'FORBIDDEN', 'Solo administración o staff pueden cargar documentos');
  }
  const body = await readJsonBody<{ title?: string; version?: string; text?: string }>(request);
  if (!body.ok) return body.response;
  const title = String(body.data.title ?? '').trim();
  const version = typeof body.data.version === 'string' ? body.data.version.trim() : '';
  const text = String(body.data.text ?? '').trim();
  if (title.length < 2) return apiError(400, 'VALIDATION_ERROR', 'El título es obligatorio');
  if (text.length < 20) return apiError(400, 'VALIDATION_ERROR', 'El documento es demasiado corto');

  const service = createServiceClient();
  if (!service) return apiError(503, 'UNAVAILABLE', 'Falta configurar SUPABASE_SERVICE_ROLE_KEY');

  try {
    const result = await ingestKnowledgeDocument(service, {
      communityId: id,
      title,
      version: version || null,
      text,
      createdByPersonId: membership.personId,
    });
    await writeAgentAudit(service, {
      communityId: id,
      actorType: 'user',
      actorId: membership.personId,
      action: 'knowledge.document_ingested',
      entityType: 'knowledge_document',
      entityId: result.documentId,
      metadata: { title, version: version || '1', chunks: result.chunkCount, pages: result.pageCount },
      requestId,
    });
    return jsonOk(
      { document_id: result.documentId, chunk_count: result.chunkCount, page_count: result.pageCount },
      requestId,
      201,
    );
  } catch (error) {
    return errorResponse(error);
  }
}
