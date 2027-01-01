import { randomUUID } from 'node:crypto';
import { getCommunityMembership } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, requireApiContext } from '@/lib/api/http';

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];

/**
 * POST /api/attachments — sube un comprobante al bucket privado `attachments`
 * en la ruta `<community_id>/manual/<uuid>-<nombre>` (FR-032). Solo miembros
 * de la PH; la RLS de Storage valida la ruta por community_id.
 */
export async function POST(request: Request) {
  const auth = await requireApiContext(request, 'api.attachments.upload');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return apiError(400, 'VALIDATION_ERROR', 'Se espera multipart/form-data con community_id y file');
  }
  const communityId = String(form.get('community_id') ?? '').trim();
  const file = form.get('file');
  if (!communityId || !(file instanceof File)) {
    return apiError(400, 'VALIDATION_ERROR', 'community_id y file son obligatorios');
  }
  const membership = await getCommunityMembership(supabase, user.id, communityId);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!ALLOWED_MIME.includes(file.type)) {
    return apiError(415, 'VALIDATION_ERROR', 'Tipo de archivo no permitido (PDF, PNG, JPEG o WebP)');
  }
  if (file.size === 0 || file.size > MAX_BYTES) {
    return apiError(413, 'VALIDATION_ERROR', 'El archivo debe pesar entre 1 byte y 10 MB');
  }

  const safeName =
    file.name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9._-]/g, '-')
      .slice(0, 80) || 'archivo';
  const path = `${communityId}/manual/${randomUUID()}-${safeName}`;
  const buffer = await file.arrayBuffer();
  const uploaded = await supabase.storage
    .from('attachments')
    .upload(path, buffer, { contentType: file.type, upsert: false });
  if (uploaded.error) return errorResponse(uploaded.error);
  return jsonOk(
    { path, name: file.name.slice(0, 120), size: file.size, mime: file.type },
    requestId,
    201,
  );
}
