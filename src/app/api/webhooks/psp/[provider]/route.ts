import { NextResponse } from 'next/server';
import { processPspWebhook } from '@/lib/payments/webhook-processor';

type RouteParams = { params: Promise<{ provider: string }> };

/**
 * POST /api/webhooks/psp/:provider — webhook de PSP (contrato webhooks-and-agents §1).
 * Verifica firma (401 si es inválida); duplicado procesado → 200 { duplicate: true }.
 */
export async function POST(request: Request, { params }: RouteParams) {
  const { provider } = await params;
  const rawBody = await request.text();
  const headers: Record<string, string | undefined> = {
    'x-mock-signature': request.headers.get('x-mock-signature') ?? undefined,
    'x-yappy-signature': request.headers.get('x-yappy-signature') ?? undefined,
    'x-pf-signature': request.headers.get('x-pf-signature') ?? undefined,
  };
  const outcome = await processPspWebhook(provider, rawBody, headers);
  return NextResponse.json(outcome.body, { status: outcome.status });
}
