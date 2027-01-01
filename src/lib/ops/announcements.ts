import type { SupabaseClient } from '@supabase/supabase-js';
import { DomainValidationError } from '@/lib/errors';
import { dispatchPendingWhatsApp } from '@/lib/ops/notifications';
import { dispatchPendingPush } from '@/lib/ops/push';

export interface CreateAnnouncementInput {
  communityId: string;
  title: string;
  body: string;
  priority?: 'normal' | 'urgent';
  createdByPersonId: string | null;
  publish?: boolean;
}

export interface CreateAnnouncementResult {
  id: string;
  status: 'draft' | 'published';
  notified?: {
    pwa: number;
    whatsapp: { sent: number; skipped: number; failed: number };
    push?: { sent: number; skipped: number; failed: number };
  };
}

/**
 * Crea un comunicado (borrador o publicado) desde el panel (US9 / FR-041).
 * Al publicar, la RPC genera las notificaciones PWA y (si es urgente) los
 * WhatsApp pendientes, que aquí se despachan y registran su entrega.
 */
export async function createAnnouncement(
  service: SupabaseClient,
  input: CreateAnnouncementInput,
): Promise<CreateAnnouncementResult> {
  const title = input.title.trim();
  const body = input.body.trim();
  const priority = input.priority ?? 'normal';
  if (title.length < 3) throw new DomainValidationError('title', 'El título es obligatorio (mínimo 3 caracteres)');
  if (body.length < 10) throw new DomainValidationError('body', 'El comunicado es demasiado corto');
  if (priority !== 'normal' && priority !== 'urgent') {
    throw new DomainValidationError('priority', 'Prioridad inválida');
  }
  const inserted = await service
    .from('announcements')
    .insert({
      community_id: input.communityId,
      title: title.slice(0, 160),
      body: body.slice(0, 6000),
      priority,
      status: 'draft',
      created_by_person_id: input.createdByPersonId,
      // La RPC publish_announcement no puede resolver auth.uid() con service role;
      // se registra aquí quién publica.
      published_by_person_id: input.createdByPersonId,
    })
    .select('id')
    .single();
  if (inserted.error) throw new Error(inserted.error.message);
  const id = (inserted.data as { id: string }).id;

  if (input.publish === false) return { id, status: 'draft' };

  const published = await service.rpc('publish_announcement', { p_announcement_id: id });
  if (published.error) throw new Error(published.error.message);
  const whatsapp = await dispatchPendingWhatsApp(service, input.communityId, id);
  const push = await dispatchPendingPush(service, input.communityId, id);
  return { id, status: 'published', notified: { pwa: 0, whatsapp, push } };
}
