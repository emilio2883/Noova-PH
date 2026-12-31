/**
 * Contrato de proveedores de pago (PSP) — FR-026.
 * Cualquier PSP local (Yappy, PagueloFácil, Tilopay, ACH) se adapta a esta
 * interfaz; el dominio de pagos nunca conoce detalles del proveedor.
 */
import type { FeePayer, OnlineMethod } from '@/modules/payments/fees';

export type ProviderId = 'yappy' | 'paguelofacil' | 'tilopay' | 'ach' | 'mock';
export type PaymentMethod = OnlineMethod | 'cash' | 'transfer';

export interface CreateIntentInput {
  intentId: string;
  communityId: string;
  unitId: string;
  amountCents: number;
  currency: 'USD' | 'PAB';
  description: string;
  method: OnlineMethod;
  feePayer: FeePayer;
  returnUrl: string;
  customerEmail: string | null;
}

export interface PaymentIntentResult {
  provider: ProviderId;
  providerRef: string;
  checkoutUrl: string;
  qrData: string | null;
  feeCents: number;
  netCents: number;
  chargeCents: number;
  expiresAt: string;
}

export type NormalizedEventType =
  | 'payment.succeeded'
  | 'payment.failed'
  | 'payment.expired'
  | 'refund.succeeded'
  | 'chargeback.created'
  | 'unknown';

export interface NormalizedPayment {
  providerRef: string;
  intentId: string | null;
  amountCents: number;
  feeCents: number;
  currency: string;
  method: PaymentMethod;
  paidAt: string;
}

export interface NormalizedPspEvent {
  provider: ProviderId;
  eventId: string;
  type: NormalizedEventType;
  payment: NormalizedPayment | null;
  raw: unknown;
}

export interface WebhookRequest {
  headers: Record<string, string | undefined>;
  rawBody: string;
}

export interface RefundResult {
  providerRef: string;
  refundRef: string;
  amountCents: number;
  status: 'succeeded' | 'pending' | 'failed';
}

export interface PaymentProvider {
  readonly id: ProviderId;
  createIntent(input: CreateIntentInput): Promise<PaymentIntentResult>;
  /** Verifica la firma del webhook (si es inválida lanza WebhookSignatureError). */
  parseWebhook(req: WebhookRequest): Promise<NormalizedPspEvent>;
  refund(paymentRef: string, amountCents: number): Promise<RefundResult>;
}

export class WebhookSignatureError extends Error {
  constructor(message = 'Firma del webhook inválida') {
    super(message);
    this.name = 'WebhookSignatureError';
  }
}

export class ProviderNotConfiguredError extends Error {
  constructor(message = 'Proveedor de pago no configurado') {
    super(message);
    this.name = 'ProviderNotConfiguredError';
  }
}

export type EnvLike = Record<string, string | undefined>;

export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
