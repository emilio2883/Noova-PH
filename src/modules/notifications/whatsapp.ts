/**
 * Adaptador de WhatsApp Cloud API (US5 / T052): verificación de firma
 * X-Hub-Signature-256, normalización de mensajes entrantes, opt-out y envío.
 * El envío real solo ocurre si hay WHATSAPP_TOKEN + WHATSAPP_PHONE_NUMBER_ID;
 * si no, queda como `skipped` (los tests usan la respuesta síncrona del webhook).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const WHATSAPP_MOCK_SECRET = 'noova-whatsapp-mock-secret';
export const WHATSAPP_OPT_OUT_KEYWORDS = ['stop', 'baja', 'no molestar', 'cancelar suscripcion'];

export interface InboundWhatsAppMessage {
  fromPhone: string;
  messageId: string;
  text: string;
  mediaUrl: string | null;
  mediaType: string | null;
  timestamp: string;
}

export function normalizePhone(value: string): string {
  return value.replace(/[^\d+]/g, '');
}

export type WhatsAppEnv = Record<string, string | undefined>;

export function whatsappAppSecret(env: WhatsAppEnv = process.env): string | null {
  const configured = env.WHATSAPP_APP_SECRET;
  if (configured) return configured;
  if (env.NODE_ENV === 'production' && env.ALLOW_MOCK_WHATSAPP !== '1') return null;
  return WHATSAPP_MOCK_SECRET;
}

/** Firma que Meta envía en `X-Hub-Signature-256`: `sha256=<hex>`. */
export function signWhatsAppBody(rawBody: string, secret: string): string {
  return `sha256=${createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')}`;
}

export function verifyWhatsAppSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string,
): boolean {
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) return false;
  const received = signatureHeader.slice('sha256='.length).toLowerCase();
  const expected = createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  if (received.length !== expected.length) return false;
  try {
    return timingSafeEqual(Buffer.from(received, 'hex'), Buffer.from(expected, 'hex'));
  } catch {
    return false;
  }
}

export function verifyWebhookChallenge(
  params: URLSearchParams,
  verifyToken: string | undefined,
): string | null {
  if (!verifyToken) return null;
  const mode = params.get('hub.mode');
  const token = params.get('hub.verify_token');
  const challenge = params.get('hub.challenge');
  if (mode === 'subscribe' && token === verifyToken && challenge) return challenge;
  return null;
}

/** Extrae el primer mensaje del payload de Meta Cloud API (o null si no aplica). */
export function parseInboundWhatsApp(payload: unknown): InboundWhatsAppMessage | null {
  if (!payload || typeof payload !== 'object') return null;
  const entries = (payload as { entry?: unknown }).entry;
  if (!Array.isArray(entries) || entries.length === 0) return null;
  const entry = entries[0] as { changes?: unknown };
  const changes = entry.changes;
  if (!Array.isArray(changes) || changes.length === 0) return null;
  const value = (changes[0] as { value?: Record<string, unknown> }).value;
  if (!value) return null;
  const messages = value.messages;
  if (!Array.isArray(messages) || messages.length === 0) return null;
  const message = messages[0] as Record<string, unknown>;
  const from = typeof message.from === 'string' ? message.from : '';
  if (!from) return null;

  const textObj = message.text as { body?: string } | undefined;
  const imageObj = message.image as { link?: string; caption?: string; mime_type?: string } | undefined;
  const audioObj = message.audio as { link?: string; mime_type?: string } | undefined;
  const documentObj = message.document as { link?: string; caption?: string; mime_type?: string } | undefined;
  const order = [imageObj, audioObj, documentObj];
  const media = order.find((item) => item && typeof item.link === 'string') ?? null;

  const text = textObj?.body ?? imageObj?.caption ?? documentObj?.caption ?? audioObj?.link ?? '';
  return {
    fromPhone: normalizePhone(from),
    messageId: typeof message.id === 'string' ? message.id : `wamid.${Date.now()}`,
    text: text.trim(),
    mediaUrl: media && typeof media.link === 'string' ? media.link : null,
    mediaType: media ? (typeof media.mime_type === 'string' ? media.mime_type : null) : null,
    timestamp: typeof message.timestamp === 'string' ? message.timestamp : String(Date.now()),
  };
}

export function isOptOutMessage(text: string): boolean {
  const normalized = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  return WHATSAPP_OPT_OUT_KEYWORDS.includes(normalized);
}

export interface WhatsAppSendResult {
  sent: boolean;
  skipped?: string;
  providerMessageId?: string;
}

/** Envía un texto por WhatsApp Cloud API si está configurado; si no, lo omite. */
export async function sendWhatsAppText(
  toPhone: string,
  text: string,
  env: WhatsAppEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<WhatsAppSendResult> {
  const token = env.WHATSAPP_TOKEN;
  const phoneId = env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneId) {
    return { sent: false, skipped: 'WhatsApp Cloud API no configurado' };
  }
  const response = await fetchImpl(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: normalizePhone(toPhone),
      type: 'text',
      text: { body: text },
    }),
  });
  if (!response.ok) return { sent: false, skipped: `HTTP ${response.status}` };
  const data = (await response.json().catch(() => ({}))) as {
    messages?: Array<{ id?: string }>;
  };
  return { sent: true, providerMessageId: data.messages?.[0]?.id };
}
