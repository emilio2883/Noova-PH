/**
 * MockProvider — PSP simulado para desarrollo, e2e y pruebas de contrato.
 * Firma los webhooks con HMAC-SHA256 (`x-mock-signature`) igual que un PSP real.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { computeFee, feeBpsFor, type OnlineMethod } from '@/modules/payments/fees';
import {
  WebhookSignatureError,
  type CreateIntentInput,
  type NormalizedEventType,
  type NormalizedPayment,
  type NormalizedPspEvent,
  type PaymentIntentResult,
  type PaymentProvider,
  type RefundResult,
  type WebhookRequest,
} from '@/modules/payments/providers/types';

export const MOCK_DEFAULT_SECRET = 'noova-ph-mock-psp-secret-dev';
export const MOCK_INTENT_TTL_MINUTES = 30;

export function mockSecret(): string {
  return process.env.MOCK_PSP_SECRET ?? MOCK_DEFAULT_SECRET;
}

export function signMockPayload(rawBody: string, secret: string = mockSecret()): string {
  return createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  try {
    return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

export interface MockEventPayload {
  event_id: string;
  type: NormalizedEventType;
  payment?: {
    provider_ref: string;
    intent_id: string | null;
    amount_cents: number;
    fee_cents?: number;
    currency: string;
    method: string;
    paid_at: string;
  };
}

export function buildMockWebhook(
  payload: MockEventPayload,
  secret: string = mockSecret(),
): { rawBody: string; signature: string } {
  const rawBody = JSON.stringify(payload);
  return { rawBody, signature: signMockPayload(rawBody, secret) };
}

function parseMockBody(rawBody: string): MockEventPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    throw new WebhookSignatureError('Cuerpo del webhook inválido');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new WebhookSignatureError('Cuerpo del webhook inválido');
  }
  return parsed as MockEventPayload;
}

export class MockProvider implements PaymentProvider {
  readonly id = 'mock' as const;

  constructor(
    private readonly options: { secret?: string; appUrl?: string } = {},
  ) {}

  private get secret(): string {
    return this.options.secret ?? mockSecret();
  }

  async createIntent(input: CreateIntentInput): Promise<PaymentIntentResult> {
    const appUrl = (this.options.appUrl ?? process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
    const fee = computeFee(input.amountCents, feeBpsFor('mock', input.method), input.feePayer);
    const expiresAt = new Date(Date.now() + MOCK_INTENT_TTL_MINUTES * 60_000).toISOString();
    return {
      provider: 'mock',
      providerRef: `mock_pi_${input.intentId.replace(/-/g, '').slice(0, 16)}`,
      checkoutUrl: `${appUrl}/pagar/${input.intentId}`,
      qrData: `noova-ph://pagar/${input.intentId}`,
      feeCents: fee.feeCents,
      netCents: fee.netCents,
      chargeCents: fee.chargeCents,
      expiresAt,
    };
  }

  async parseWebhook(req: WebhookRequest): Promise<NormalizedPspEvent> {
    const signature = req.headers['x-mock-signature'] ?? '';
    const expected = signMockPayload(req.rawBody, this.secret);
    if (!safeEqualHex(signature, expected)) {
      throw new WebhookSignatureError();
    }
    const payload = parseMockBody(req.rawBody);
    if (typeof payload.event_id !== 'string' || payload.event_id.trim() === '') {
      throw new WebhookSignatureError('Evento sin event_id');
    }
    let payment: NormalizedPayment | null = null;
    if (payload.payment) {
      const raw = payload.payment;
      payment = {
        providerRef: String(raw.provider_ref ?? ''),
        intentId: raw.intent_id ?? null,
        amountCents: Number(raw.amount_cents),
        feeCents: Number(raw.fee_cents ?? 0),
        currency: String(raw.currency ?? 'USD'),
        method: raw.method as NormalizedPayment['method'],
        paidAt: String(raw.paid_at ?? new Date().toISOString()),
      };
    }
    const type: NormalizedEventType = [
      'payment.succeeded',
      'payment.failed',
      'payment.expired',
      'refund.succeeded',
      'chargeback.created',
    ].includes(payload.type)
      ? payload.type
      : 'unknown';
    return { provider: 'mock', eventId: payload.event_id, type, payment, raw: payload };
  }

  async refund(paymentRef: string, amountCents: number): Promise<RefundResult> {
    return {
      providerRef: paymentRef,
      refundRef: `mock_rf_${paymentRef.slice(-12)}_${amountCents}`,
      amountCents,
      status: 'succeeded',
    };
  }
}

export function mockMethodFromString(value: string): OnlineMethod {
  return value === 'ach' || value === 'card' ? value : 'yappy';
}
