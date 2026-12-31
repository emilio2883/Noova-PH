import { NextResponse } from 'next/server';
import { publicOrigin } from '@/lib/api/http';
import { handleWhatsAppInbound } from '@/lib/agents/whatsapp-flow';
import { createServiceClient } from '@/lib/payments/supabase-admin';
import {
  parseInboundWhatsApp,
  verifyWebhookChallenge,
  verifyWhatsAppSignature,
  whatsappAppSecret,
} from '@/modules/notifications/whatsapp';

/** GET /api/webhooks/whatsapp — verificación de Meta (hub.challenge). */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const challenge = verifyWebhookChallenge(params, process.env.WHATSAPP_VERIFY_TOKEN);
  if (!challenge) {
    return NextResponse.json({ ok: false, error: 'Verificación inválida' }, { status: 403 });
  }
  return new Response(challenge, { status: 200, headers: { 'content-type': 'text/plain' } });
}

/**
 * POST /api/webhooks/whatsapp — mensajes entrantes (contrato §2): valida
 * X-Hub-Signature-256, normaliza el mensaje y responde 200 rápido.
 */
export async function POST(request: Request) {
  const rawBody = await request.text();
  const secret = whatsappAppSecret();
  if (!secret) {
    return NextResponse.json({ ok: false, error: 'WhatsApp no configurado' }, { status: 503 });
  }
  const signature = request.headers.get('x-hub-signature-256');
  if (!verifyWhatsAppSignature(rawBody, signature, secret)) {
    return NextResponse.json({ ok: false, error: 'Firma inválida' }, { status: 401 });
  }
  let payload: unknown;
  try {
    payload = JSON.parse(rawBody) as unknown;
  } catch {
    return NextResponse.json({ ok: false, error: 'JSON inválido' }, { status: 400 });
  }
  const inbound = parseInboundWhatsApp(payload);
  if (!inbound) return NextResponse.json({ ok: true, ignored: true });

  const service = createServiceClient();
  if (!service) {
    return NextResponse.json({ ok: false, error: 'Supabase no configurado' }, { status: 503 });
  }
  try {
    const result = await handleWhatsAppInbound(
      service,
      {
        fromPhone: inbound.fromPhone,
        text: inbound.text,
        mediaUrl: inbound.mediaUrl,
        messageId: inbound.messageId,
      },
      { appUrl: publicOrigin(request) },
    );
    return NextResponse.json({ ok: true, status: result.status });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : 'Error al procesar el mensaje' },
      { status: 500 },
    );
  }
}
