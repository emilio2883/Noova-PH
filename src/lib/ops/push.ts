import type { SupabaseClient } from '@supabase/supabase-js';
import type { DispatchResult } from '@/lib/ops/notifications';
import {
  buildPushPayload,
  createWebPushSender,
  type PushSubscriptionRecord,
} from '@/modules/notifications/web-push';

interface PendingPushRow {
  id: string;
  person_id: string;
  title: string;
  body: string;
}

interface SubscriptionRow extends PushSubscriptionRecord {
  person_id: string;
}

/**
 * Despacha las notificaciones Web Push pendientes de una PH (o de una entidad)
 * y registra su estado (`sent`/`skipped`/`failed`). Sin VAPID configurado o sin
 * suscripción del residente, la notificación queda `skipped` (FR-040/SC-007).
 */
export async function dispatchPendingPush(
  service: SupabaseClient,
  communityId: string,
  entityId?: string | null,
): Promise<DispatchResult> {
  let query = service
    .from('notifications')
    .select('id, person_id, title, body')
    .eq('community_id', communityId)
    .eq('channel', 'push')
    .eq('status', 'pending')
    .limit(200);
  if (entityId) query = query.eq('entity_id', entityId);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as unknown as PendingPushRow[];
  const result: DispatchResult = { sent: 0, skipped: 0, failed: 0 };
  if (rows.length === 0) return result;

  const sender = createWebPushSender({
    VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY,
    VAPID_SUBJECT: process.env.VAPID_SUBJECT,
  });

  const personIds = [...new Set(rows.map((row) => row.person_id))];
  const { data: subsData } = await service
    .from('push_subscriptions')
    .select('person_id, endpoint, p256dh, auth')
    .in('person_id', personIds);
  const subsByPerson = new Map<string, SubscriptionRow[]>();
  for (const sub of (subsData ?? []) as unknown as SubscriptionRow[]) {
    const list = subsByPerson.get(sub.person_id) ?? [];
    list.push(sub);
    subsByPerson.set(sub.person_id, list);
  }

  for (const row of rows) {
    if (!sender.configured) {
      await service
        .from('notifications')
        .update({ status: 'skipped', error: 'Web push no configurado (VAPID)' })
        .eq('id', row.id);
      result.skipped += 1;
      continue;
    }
    const subscriptions = subsByPerson.get(row.person_id) ?? [];
    if (subscriptions.length === 0) {
      await service
        .from('notifications')
        .update({ status: 'skipped', error: 'Sin suscripción push del residente' })
        .eq('id', row.id);
      result.skipped += 1;
      continue;
    }
    const payload = buildPushPayload(row.title, row.body, '/mi-espacio');
    let anySent = false;
    let lastError: string | undefined;
    for (const sub of subscriptions) {
      const sent = await sender.send(
        { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth },
        payload,
      );
      if (sent.status === 'sent') anySent = true;
      else lastError = sent.error;
    }
    if (anySent) {
      await service
        .from('notifications')
        .update({ status: 'sent', sent_at: new Date().toISOString() })
        .eq('id', row.id);
      result.sent += 1;
    } else {
      await service
        .from('notifications')
        .update({ status: 'failed', error: lastError ?? 'No se pudo enviar el push' })
        .eq('id', row.id);
      result.failed += 1;
    }
  }
  return result;
}
