import type { SupabaseClient } from '@supabase/supabase-js';
import { sendWhatsAppText } from '@/modules/notifications/whatsapp';

export interface DispatchResult {
  sent: number;
  skipped: number;
  failed: number;
}

interface PendingRow {
  id: string;
  person_id: string;
  title: string;
  body: string;
}

interface PersonRow {
  id: string;
  phone_e164: string | null;
  whatsapp_opt_in_at: string | null;
}

/**
 * Despacha las notificaciones de WhatsApp pendientes de una PH (o de una
 * entidad) y registra el estado de entrega (`sent`/`skipped`/`failed`) —
 * FR-040 / SC-007. Sin WHATSAPP_TOKEN el envío queda `skipped`.
 */
export async function dispatchPendingWhatsApp(
  service: SupabaseClient,
  communityId: string,
  entityId?: string | null,
): Promise<DispatchResult> {
  let query = service
    .from('notifications')
    .select('id, person_id, title, body')
    .eq('community_id', communityId)
    .eq('channel', 'whatsapp')
    .eq('status', 'pending')
    .limit(200);
  if (entityId) query = query.eq('entity_id', entityId);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as unknown as PendingRow[];
  const result: DispatchResult = { sent: 0, skipped: 0, failed: 0 };
  if (rows.length === 0) return result;

  const personIds = [...new Set(rows.map((row) => row.person_id))];
  const { data: peopleData } = await service
    .from('people')
    .select('id, phone_e164, whatsapp_opt_in_at')
    .in('id', personIds);
  const people = new Map<string, PersonRow>();
  for (const person of (peopleData ?? []) as unknown as PersonRow[]) {
    people.set(person.id, person);
  }

  for (const row of rows) {
    const person = people.get(row.person_id);
    if (!person?.phone_e164 || !person.whatsapp_opt_in_at) {
      await service
        .from('notifications')
        .update({ status: 'skipped', error: 'Sin teléfono registrado u opt-in de WhatsApp' })
        .eq('id', row.id);
      result.skipped += 1;
      continue;
    }
    try {
      const sent = await sendWhatsAppText(person.phone_e164, `${row.title}\n\n${row.body}`);
      if (sent.sent) {
        await service
          .from('notifications')
          .update({ status: 'sent', sent_at: new Date().toISOString() })
          .eq('id', row.id);
        result.sent += 1;
      } else {
        await service
          .from('notifications')
          .update({ status: 'skipped', error: sent.skipped ?? null })
          .eq('id', row.id);
        result.skipped += 1;
      }
    } catch (err) {
      await service
        .from('notifications')
        .update({
          status: 'failed',
          error: err instanceof Error ? err.message.slice(0, 200) : 'Error de envío',
        })
        .eq('id', row.id);
      result.failed += 1;
    }
  }
  return result;
}
