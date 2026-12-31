import type { SupabaseClient } from '@supabase/supabase-js';
import { SURVEY_DELAY_HOURS } from '@/modules/ops/pqrs';

export interface SurveySweepResult {
  sent: number;
  ticketIds: string[];
}

interface ClosedTicketRow {
  id: string;
  community_id: string;
  folio: string;
  person_id: string | null;
  closed_at: string | null;
}

/**
 * Barrido de encuestas de satisfacción (US7 / FR-043): tickets cerrados hace
 * ≥ 24 h sin encuesta enviada → marca `survey_sent_at`, registra el evento,
 * notifica al residente y audita. Idempotente (se puede correr por cron).
 */
export async function runTicketSurveySweep(
  service: SupabaseClient,
  now: Date = new Date(),
): Promise<SurveySweepResult> {
  const cutoff = new Date(now.getTime() - SURVEY_DELAY_HOURS * 3_600_000).toISOString();
  const { data, error } = await service
    .from('tickets')
    .select('id, community_id, folio, person_id, closed_at')
    .eq('status', 'closed')
    .not('closed_at', 'is', null)
    .lte('closed_at', cutoff)
    .is('survey_sent_at', null)
    .limit(200);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as unknown as ClosedTicketRow[];
  const ticketIds: string[] = [];
  for (const ticket of rows) {
    const updated = await service
      .from('tickets')
      .update({ survey_sent_at: now.toISOString() })
      .eq('id', ticket.id)
      .is('survey_sent_at', null)
      .select('id');
    if (updated.error) throw new Error(updated.error.message);
    if ((updated.data ?? []).length === 0) continue;

    const event = await service.from('ticket_events').insert({
      community_id: ticket.community_id,
      ticket_id: ticket.id,
      actor_type: 'system',
      kind: 'survey_sent',
      note: 'Encuesta de satisfacción enviada',
    });
    if (event.error) throw new Error(event.error.message);

    if (ticket.person_id) {
      await service.from('notifications').insert({
        community_id: ticket.community_id,
        person_id: ticket.person_id,
        channel: 'pwa',
        kind: 'ticket_survey',
        title: `¿Cómo te atendimos? Ticket ${ticket.folio}`,
        body: 'Cuéntanos del 1 al 5 qué tan satisfecho quedaste con la resolución de tu ticket.',
        entity_type: 'ticket',
        entity_id: ticket.id,
        status: 'sent',
      });
    }
    await service.from('audit_log').insert({
      community_id: ticket.community_id,
      actor_type: 'system',
      actor_id: 'ticket-survey-cron',
      action: 'ticket.survey_sent',
      entity_type: 'ticket',
      entity_id: ticket.id,
      metadata: { folio: ticket.folio },
    });
    ticketIds.push(ticket.id);
  }
  return { sent: ticketIds.length, ticketIds };
}
