import { NextResponse } from 'next/server';
import { apiError, publicOrigin, readJsonBody } from '@/lib/api/http';
import { handleWhatsAppInbound, isWhatsAppMockMode } from '@/lib/agents/whatsapp-flow';
import { createServiceClient } from '@/lib/payments/supabase-admin';

/**
 * POST /api/webhooks/whatsapp/simulate — inyecta un mensaje entrante como si
 * llegara de Meta (solo en modo mock/desarrollo). Body: { phone, text }.
 * Devuelve las respuestas y, en modo mock, el OTP generado (`dev_otp`).
 */
export async function POST(request: Request) {
  if (!isWhatsAppMockMode()) {
    return apiError(404, 'NOT_FOUND', 'Simulación no disponible en producción');
  }
  const body = await readJsonBody<{ phone?: string; text?: string; media_url?: string | null }>(request);
  if (!body.ok) return body.response;
  const phone = String(body.data.phone ?? '').trim();
  const text = String(body.data.text ?? '').trim();
  if (phone.length < 6) return apiError(400, 'VALIDATION_ERROR', 'phone es obligatorio');
  if (text.length === 0 || text.length > 2000) {
    return apiError(400, 'VALIDATION_ERROR', 'text debe tener entre 1 y 2000 caracteres');
  }
  const service = createServiceClient();
  if (!service) {
    return apiError(503, 'UNAVAILABLE', 'Falta configurar SUPABASE_SERVICE_ROLE_KEY');
  }
  try {
    const result = await handleWhatsAppInbound(
      service,
      { fromPhone: phone, text, mediaUrl: body.data.media_url ?? null },
      { appUrl: publicOrigin(request) },
    );
    return NextResponse.json({
      ok: true,
      status: result.status,
      replies: result.replies,
      conversation_id: result.conversationId,
      dev_otp: result.devOtp ?? null,
      pending_approvals: result.pendingApprovals ?? [],
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : 'Error al procesar el mensaje' },
      { status: 500 },
    );
  }
}
