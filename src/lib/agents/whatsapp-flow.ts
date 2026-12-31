import { createHash, randomInt } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { writeAgentAudit } from '@/lib/agents/audit';
import { handleChatInbound } from '@/lib/agents/chat';
import type { LlmConfig } from '@/modules/agents/llm';
import { isOptOutMessage, normalizePhone, sendWhatsAppText } from '@/modules/notifications/whatsapp';

export const OTP_TTL_MINUTES = 10;
export const OTP_MAX_ATTEMPTS = 5;

export type WhatsAppFlowStatus =
  | 'unregistered'
  | 'opt_out'
  | 'otp_sent'
  | 'otp_invalid'
  | 'otp_expired'
  | 'otp_locked'
  | 'verified'
  | 'chat'
  | 'handoff';

export interface WhatsAppInboundInput {
  fromPhone: string;
  text: string;
  mediaUrl?: string | null;
  messageId?: string | null;
}

export interface WhatsAppFlowResult {
  status: WhatsAppFlowStatus;
  replies: string[];
  conversationId: string | null;
  devOtp?: string | null;
  pendingApprovals?: Array<{ actionId: string; summary: string }>;
}

export interface WhatsAppFlowOptions {
  appUrl: string;
  llm?: LlmConfig;
  now?: () => Date;
  providerId?: string | null;
}

/** En desarrollo/tests el OTP se devuelve en la respuesta para poder automatizar. */
export function isWhatsAppMockMode(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV !== 'production' || env.ALLOW_MOCK_WHATSAPP === '1';
}

export function generateOtpCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export function hashVerificationCode(code: string): string {
  return createHash('sha256').update(code.trim()).digest('hex');
}

interface ConversationRow {
  id: string;
  verified_at: string | null;
  verification_code_hash: string | null;
  verification_expires_at: string | null;
  verification_attempts: number;
}

/**
 * Flujo de WhatsApp (US5 / T052): opt-out → identificación por teléfono
 * registrado → OTP obligatorio antes de exponer datos → asistente. Toda la
 * conversación queda persistida y auditada (Art. I/III).
 */
export async function handleWhatsAppInbound(
  service: SupabaseClient,
  inbound: WhatsAppInboundInput,
  options: WhatsAppFlowOptions,
): Promise<WhatsAppFlowResult> {
  const now = options.now?.() ?? new Date();
  const phone = normalizePhone(inbound.fromPhone);
  const text = (inbound.text ?? '').trim();

  const deliver = async (body: string): Promise<void> => {
    try {
      await sendWhatsAppText(phone, body);
    } catch {
      // El envío es best-effort: el webhook ya registra el mensaje saliente.
    }
  };

  if (isOptOutMessage(text)) {
    await service.from('people').update({ whatsapp_opt_in_at: null }).eq('phone_e164', phone);
    const reply =
      'Listo. No te enviaremos más mensajes proactivos por WhatsApp. Si en el futuro quieres volver a recibirlos, escribe HOLA.';
    await deliver(reply);
    return { status: 'opt_out', replies: [reply], conversationId: null };
  }

  const personResult = await service
    .from('people')
    .select('id, full_name')
    .eq('phone_e164', phone)
    .limit(1)
    .maybeSingle();
  const person = personResult.data as { id: string; full_name: string } | null;
  if (!person) {
    const reply =
      'No encontré este número registrado en Noova PH. Pide a la administración de tu PH que registre tu teléfono o ingresa al portal web.';
    await deliver(reply);
    return { status: 'unregistered', replies: [reply], conversationId: null };
  }

  const membershipResult = await service
    .from('memberships')
    .select('community_id, role')
    .eq('person_id', person.id)
    .eq('status', 'active')
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  const membership = membershipResult.data as { community_id: string; role: string } | null;
  if (!membership) {
    const reply = 'Tu número está registrado pero no tienes una comunidad activa en Noova PH.';
    await deliver(reply);
    return { status: 'unregistered', replies: [reply], conversationId: null };
  }
  const communityId = membership.community_id;

  const existingResult = await service
    .from('conversations')
    .select('id, verified_at, verification_code_hash, verification_expires_at, verification_attempts')
    .eq('community_id', communityId)
    .eq('phone_e164', phone)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  let conversation = existingResult.data as unknown as ConversationRow | null;
  if (!conversation) {
    const created = await service
      .from('conversations')
      .insert({
        community_id: communityId,
        channel: 'whatsapp',
        person_id: person.id,
        phone_e164: phone,
        status: 'open',
      })
      .select('id, verified_at, verification_code_hash, verification_expires_at, verification_attempts')
      .single();
    if (created.error) throw new Error(created.error.message);
    conversation = created.data as unknown as ConversationRow;
  }

  if (!conversation.verified_at) {
    const isCode = /^\d{6}$/.test(text);
    if (isCode && conversation.verification_code_hash) {
      const expiresAt = conversation.verification_expires_at
        ? Date.parse(conversation.verification_expires_at)
        : 0;
      if (!Number.isFinite(expiresAt) || expiresAt <= now.getTime()) {
        await service
          .from('conversations')
          .update({ verification_code_hash: null, verification_expires_at: null })
          .eq('id', conversation.id);
        const reply = 'Tu código de verificación expiró. Escribe HOLA para recibir uno nuevo.';
        await deliver(reply);
        return { status: 'otp_expired', replies: [reply], conversationId: conversation.id };
      }
      if (conversation.verification_attempts >= OTP_MAX_ATTEMPTS) {
        const reply =
          'Demasiados intentos fallidos. Escribe HOLA para solicitar un código nuevo o contacta a la administración.';
        await deliver(reply);
        return { status: 'otp_locked', replies: [reply], conversationId: conversation.id };
      }
      if (hashVerificationCode(text) !== conversation.verification_code_hash) {
        await service
          .from('conversations')
          .update({ verification_attempts: conversation.verification_attempts + 1 })
          .eq('id', conversation.id);
        await writeAgentAudit(service, {
          communityId,
          actorType: 'agent',
          actorId: person.id,
          action: 'agent.otp_failed',
          entityType: 'conversation',
          entityId: conversation.id,
          metadata: { attempts: conversation.verification_attempts + 1 },
        });
        const reply = 'Código incorrecto. Verifica los 6 dígitos o escribe HOLA para recibir uno nuevo.';
        await deliver(reply);
        return { status: 'otp_invalid', replies: [reply], conversationId: conversation.id };
      }
      const verified = await service
        .from('conversations')
        .update({
          verified_at: now.toISOString(),
          person_id: person.id,
          verification_code_hash: null,
          verification_expires_at: null,
          verification_attempts: 0,
          updated_at: now.toISOString(),
        })
        .eq('id', conversation.id);
      if (verified.error) throw new Error(verified.error.message);
      await writeAgentAudit(service, {
        communityId,
        actorType: 'agent',
        actorId: person.id,
        action: 'agent.identity_verified',
        entityType: 'conversation',
        entityId: conversation.id,
        metadata: { channel: 'whatsapp' },
      });
      const reply =
        '¡Listo! Tu identidad está verificada. Ya puedes preguntarme por tu saldo, pagos, reservas, reportar un problema o consultar el reglamento.';
      await deliver(reply);
      return { status: 'verified', replies: [reply], conversationId: conversation.id };
    }

    const code = generateOtpCode();
    const expiresAtIso = new Date(now.getTime() + OTP_TTL_MINUTES * 60_000).toISOString();
    const updated = await service
      .from('conversations')
      .update({
        person_id: person.id,
        verification_code_hash: hashVerificationCode(code),
        verification_expires_at: expiresAtIso,
        verification_attempts: 0,
        updated_at: now.toISOString(),
      })
      .eq('id', conversation.id);
    if (updated.error) throw new Error(updated.error.message);
    await writeAgentAudit(service, {
      communityId,
      actorType: 'agent',
      actorId: person.id,
      action: 'agent.otp_sent',
      entityType: 'conversation',
      entityId: conversation.id,
      metadata: { channel: 'whatsapp', expires_at: expiresAtIso },
    });
    await sendWhatsAppText(
      phone,
      `Tu código de verificación de Noova PH es ${code}. Vence en ${OTP_TTL_MINUTES} minutos. No lo compartas con nadie.`,
    ).catch(() => undefined);
    const reply = `Para proteger tus datos, te envié un código de 6 dígitos al ${phone}. Respóndelo aquí para verificar tu identidad.`;
    return {
      status: 'otp_sent',
      replies: [reply],
      conversationId: conversation.id,
      devOtp: isWhatsAppMockMode() ? code : null,
    };
  }

  const result = await handleChatInbound({
    service,
    communityId,
    conversationId: conversation.id,
    personId: person.id,
    role: membership.role,
    verified: true,
    text,
    channel: 'whatsapp',
    appUrl: options.appUrl,
    llm: options.llm,
    deps: { now: () => now, providerId: options.providerId ?? null },
  });
  await deliver(result.reply);
  return {
    status: result.handoff ? 'handoff' : 'chat',
    replies: [result.reply],
    conversationId: conversation.id,
    pendingApprovals: result.pendingApprovals,
  };
}
