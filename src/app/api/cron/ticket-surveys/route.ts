import { NextResponse } from 'next/server';
import { apiError } from '@/lib/api/http';
import { runTicketSurveySweep } from '@/lib/ops/tickets';
import { createServiceClient } from '@/lib/payments/supabase-admin';

/**
 * POST /api/cron/ticket-surveys — envía la encuesta de satisfacción de los
 * tickets cerrados hace ≥ 24 h (US7 / FR-043). Requiere CRON_SECRET.
 */
export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return apiError(503, 'UNAVAILABLE', 'CRON_SECRET no configurado');
  if (request.headers.get('authorization') !== `Bearer ${secret}`) {
    return apiError(401, 'UNAUTHENTICATED', 'No autorizado');
  }
  const service = createServiceClient();
  if (!service) return apiError(503, 'UNAVAILABLE', 'Falta configurar SUPABASE_SERVICE_ROLE_KEY');
  try {
    const result = await runTicketSurveySweep(service);
    return NextResponse.json({ ok: true, sent: result.sent, ticket_ids: result.ticketIds });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : 'Error en el barrido' },
      { status: 500 },
    );
  }
}
