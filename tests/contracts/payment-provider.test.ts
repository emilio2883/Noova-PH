import { describe, expect, it } from 'vitest';
import { computeFee, feeBpsFor } from '@/modules/payments/fees';
import {
  MockProvider,
  buildMockWebhook,
  signMockPayload,
} from '@/modules/payments/providers/mock';
import {
  PagueloFacilProvider,
  paguelofacilConfigFromEnv,
} from '@/modules/payments/providers/paguelofacil';
import {
  defaultProviderId,
  getProvider,
  isMockPaymentsAllowed,
  resolveProvider,
} from '@/modules/payments/providers/registry';
import {
  centsToDecimalString,
  hmacHex,
  providerAmountToCents,
  verifyHmacHex,
} from '@/modules/payments/providers/shared';
import {
  ProviderNotConfiguredError,
  WebhookSignatureError,
  type CreateIntentInput,
  type FetchLike,
  type PaymentProvider,
} from '@/modules/payments/providers/types';
import { YappyProvider, yappyConfigFromEnv } from '@/modules/payments/providers/yappy';

const INTENT_ID = '11111111-2222-4333-8444-555555555555';

function intentInput(overrides: Partial<CreateIntentInput> = {}): CreateIntentInput {
  return {
    intentId: INTENT_ID,
    communityId: 'c1',
    unitId: 'u1',
    amountCents: 10_100,
    currency: 'USD',
    description: 'Cuota ordinaria 2026-01',
    method: 'yappy',
    feePayer: 'community',
    returnUrl: 'http://127.0.0.1:3100/pagar/' + INTENT_ID,
    customerEmail: 'vecino@test.noova.local',
    ...overrides,
  };
}

type FetchCall = { url: string; method?: string; headers?: Record<string, string>; body?: string };

function fakeFetch(responder: (call: FetchCall) => { ok: boolean; status?: number; json?: unknown }): {
  fetchImpl: FetchLike;
  calls: FetchCall[];
} {
  const calls: FetchCall[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    const call: FetchCall = { url, method: init?.method, headers: init?.headers, body: init?.body };
    calls.push(call);
    const result = responder(call);
    return {
      ok: result.ok,
      status: result.status ?? (result.ok ? 200 : 500),
      json: async () => result.json ?? {},
    };
  };
  return { fetchImpl, calls };
}

const CONFIG = { merchantId: 'merch-1', secret: 's3cret-test', apiUrl: 'https://psp.test' };

describe('contrato PaymentProvider — MockProvider', () => {
  const provider = new MockProvider({ secret: 'mock-secret', appUrl: 'http://127.0.0.1:3100' });

  it('createIntent devuelve referencia, checkout, QR y comisión', async () => {
    const result = await provider.createIntent(intentInput());
    const fee = computeFee(10_100, feeBpsFor('mock', 'yappy'), 'community');
    expect(result).toMatchObject({
      provider: 'mock',
      feeCents: fee.feeCents,
      netCents: fee.netCents,
      chargeCents: 10_100,
      checkoutUrl: `http://127.0.0.1:3100/pagar/${INTENT_ID}`,
    });
    expect(result.providerRef).toMatch(/^mock_pi_[0-9a-f]{16}$/);
    expect(result.qrData).toContain(INTENT_ID);
    expect(Date.parse(result.expiresAt)).toBeGreaterThan(Date.now());
  });

  it('createIntent con fee_payer resident suma la comisión al total', async () => {
    const result = await provider.createIntent(intentInput({ feePayer: 'resident' }));
    expect(result).toMatchObject({ chargeCents: 10_353, netCents: 10_100, feeCents: 253 });
  });

  it('parseWebhook valida la firma y normaliza el evento', async () => {
    const { rawBody, signature } = buildMockWebhook(
      {
        event_id: 'evt_1',
        type: 'payment.succeeded',
        payment: {
          provider_ref: 'mock_pi_abc',
          intent_id: INTENT_ID,
          amount_cents: 10_100,
          fee_cents: 253,
          currency: 'USD',
          method: 'yappy',
          paid_at: '2026-01-10T15:00:00.000Z',
        },
      },
      'mock-secret',
    );
    const event = await provider.parseWebhook({ rawBody, headers: { 'x-mock-signature': signature } });
    expect(event).toMatchObject({
      provider: 'mock',
      eventId: 'evt_1',
      type: 'payment.succeeded',
      payment: {
        providerRef: 'mock_pi_abc',
        intentId: INTENT_ID,
        amountCents: 10_100,
        feeCents: 253,
        currency: 'USD',
        method: 'yappy',
      },
    });
  });

  it('parseWebhook rechaza firma inválida y cuerpos inválidos', async () => {
    await expect(
      provider.parseWebhook({ rawBody: '{}', headers: { 'x-mock-signature': 'deadbeef' } }),
    ).rejects.toThrow(WebhookSignatureError);
    const badJson = 'no-es-json';
    await expect(
      provider.parseWebhook({
        rawBody: badJson,
        headers: { 'x-mock-signature': signMockPayload(badJson, 'mock-secret') },
      }),
    ).rejects.toThrow(WebhookSignatureError);
    const noId = JSON.stringify({ type: 'payment.succeeded' });
    await expect(
      provider.parseWebhook({
        rawBody: noId,
        headers: { 'x-mock-signature': signMockPayload(noId, 'mock-secret') },
      }),
    ).rejects.toThrow(/event_id/);
  });

  it('normaliza tipos desconocidos, eventos sin payment y reembolsos', async () => {
    const raw = JSON.stringify({ event_id: 'evt_3', type: 'algo.raro' });
    const event = await provider.parseWebhook({
      rawBody: raw,
      headers: { 'x-mock-signature': signMockPayload(raw, 'mock-secret') },
    });
    expect(event.type).toBe('unknown');
    expect(event.payment).toBeNull();

    await expect(provider.refund('mock_pi_abc', 10_100)).resolves.toMatchObject({
      providerRef: 'mock_pi_abc',
      amountCents: 10_100,
      status: 'succeeded',
    });
  });
});

describe('contrato PaymentProvider — YappyProvider (fixtures)', () => {
  function yappy(fetchImpl: FetchLike) {
    return new YappyProvider({ ...CONFIG, fetchImpl });
  }

  it('createIntent firma la petición y mapea la respuesta del PSP', async () => {
    const { fetchImpl, calls } = fakeFetch(() => ({
      ok: true,
      json: {
        payment_id: 'pay_1',
        checkout_url: 'https://psp.test/checkout/pay_1',
        qr_data: 'yappy://pay_1',
        expires_at: '2026-01-10T16:00:00.000Z',
      },
    }));
    const result = await yappy(fetchImpl).createIntent(intentInput());
    expect(result).toEqual({
      provider: 'yappy',
      providerRef: 'pay_1',
      checkoutUrl: 'https://psp.test/checkout/pay_1',
      qrData: 'yappy://pay_1',
      feeCents: 253,
      netCents: 9_847,
      chargeCents: 10_100,
      expiresAt: '2026-01-10T16:00:00.000Z',
    });
    const call = calls[0] as FetchCall;
    expect(call.url).toBe('https://psp.test/payments');
    expect(call.method).toBe('POST');
    expect(call.headers?.['x-merchant-id']).toBe('merch-1');
    expect(call.headers?.['x-yappy-signature']).toBe(hmacHex('s3cret-test', call.body ?? ''));
    const sent = JSON.parse(call.body ?? '{}') as Record<string, unknown>;
    expect(sent).toMatchObject({ merchant_id: 'merch-1', order_id: INTENT_ID, amount: '101.00', currency: 'USD' });
  });

  it('createIntent propaga rechazos y respuestas inválidas', async () => {
    const { fetchImpl } = fakeFetch(() => ({ ok: false, status: 503 }));
    await expect(yappy(fetchImpl).createIntent(intentInput())).rejects.toThrow(/HTTP 503/);
    const { fetchImpl: bad } = fakeFetch(() => ({ ok: true, json: { nada: true } }));
    await expect(yappy(bad).createIntent(intentInput())).rejects.toThrow(/Respuesta inválida/);
  });

  it('parseWebhook verifica firma y mapea estados E/F/X/R', async () => {
    const sign = (raw: string) => hmacHex('s3cret-test', raw);
    const payloadFor = (status: string, extra: Record<string, unknown> = {}) =>
      JSON.stringify({
        event_id: `yevt_${status}`,
        status,
        payment_id: 'pay_1',
        order_id: INTENT_ID,
        amount: '101.00',
        fee: '2.53',
        currency: 'USD',
        paid_at: '2026-01-10T15:00:00-05:00',
        ...extra,
      });

    const provider = yappy(fakeFetch(() => ({ ok: true })).fetchImpl);
    const ok = payloadFor('E');
    const event = await provider.parseWebhook({ rawBody: ok, headers: { 'x-yappy-signature': sign(ok) } });
    expect(event).toMatchObject({
      provider: 'yappy',
      eventId: 'yevt_E',
      type: 'payment.succeeded',
      payment: { providerRef: 'pay_1', intentId: INTENT_ID, amountCents: 10_100, feeCents: 253, method: 'yappy' },
    });
    for (const [status, type] of [
      ['F', 'payment.failed'],
      ['X', 'payment.expired'],
      ['R', 'refund.succeeded'],
      ['Z', 'unknown'],
    ] as const) {
      const raw = payloadFor(status);
      const parsed = await provider.parseWebhook({ rawBody: raw, headers: { 'x-yappy-signature': sign(raw) } });
      expect(parsed.type).toBe(type);
    }
    const noPayment = JSON.stringify({ event_id: 'yevt_np', status: 'X' });
    const parsedNoPayment = await provider.parseWebhook({
      rawBody: noPayment,
      headers: { 'x-yappy-signature': sign(noPayment) },
    });
    expect(parsedNoPayment.payment).toBeNull();

    await expect(
      provider.parseWebhook({ rawBody: ok, headers: { 'x-yappy-signature': 'abc' } }),
    ).rejects.toThrow(WebhookSignatureError);
    const badJson = 'x=1';
    await expect(
      provider.parseWebhook({ rawBody: badJson, headers: { 'x-yappy-signature': sign(badJson) } }),
    ).rejects.toThrow(WebhookSignatureError);
    const noId = JSON.stringify({ status: 'E' });
    await expect(
      provider.parseWebhook({ rawBody: noId, headers: { 'x-yappy-signature': sign(noId) } }),
    ).rejects.toThrow(/event_id/);
  });

  it('refund firma la petición y mapea el estado', async () => {
    const { fetchImpl, calls } = fakeFetch(() => ({
      ok: true,
      json: { refund_id: 'rf_1', status: 'ok' },
    }));
    const result = await yappy(fetchImpl).refund('pay_1', 10_100);
    expect(result).toEqual({ providerRef: 'pay_1', refundRef: 'rf_1', amountCents: 10_100, status: 'succeeded' });
    const call = calls[0] as FetchCall;
    expect(call.url).toBe('https://psp.test/payments/pay_1/refunds');
    expect(JSON.parse(call.body ?? '{}')).toEqual({ amount: '101.00' });
    expect(call.headers?.['x-yappy-signature']).toBe(hmacHex('s3cret-test', call.body ?? ''));

    const { fetchImpl: pending } = fakeFetch(() => ({ ok: true, json: { status: 'pending' } }));
    await expect(yappy(pending).refund('pay_1', 100)).resolves.toMatchObject({ status: 'pending' });
    const { fetchImpl: failed } = fakeFetch(() => ({ ok: false, status: 400 }));
    await expect(yappy(failed).refund('pay_1', 100)).rejects.toThrow(/HTTP 400/);
  });
});

describe('contrato PaymentProvider — PagueloFacilProvider (fixtures)', () => {
  function pf(fetchImpl: FetchLike) {
    return new PagueloFacilProvider({ ...CONFIG, fetchImpl });
  }

  it('createIntent soporta tarjeta y ACH con su comisión', async () => {
    const { fetchImpl, calls } = fakeFetch(() => ({
      ok: true,
      json: { session_id: 'sess_1', checkout_url: 'https://psp.test/pay/sess_1' },
    }));
    const card = await pf(fetchImpl).createIntent(intentInput({ method: 'card' }));
    expect(card).toMatchObject({
      provider: 'paguelofacil',
      providerRef: 'sess_1',
      feeCents: 293,
      netCents: 9_807,
      chargeCents: 10_100,
      qrData: null,
    });
    const ach = await pf(fetchImpl).createIntent(intentInput({ method: 'ach' }));
    expect(ach).toMatchObject({ feeCents: 152, netCents: 9_948 });
    const sent = JSON.parse((calls[1] as FetchCall).body ?? '{}') as Record<string, unknown>;
    expect(sent).toMatchObject({ method: 'ach', amount: '101.00', order_id: INTENT_ID });
    expect((calls[1] as FetchCall).headers?.['x-pf-signature']).toBe(
      hmacHex('s3cret-test', (calls[1] as FetchCall).body ?? ''),
    );

    const { fetchImpl: failing } = fakeFetch(() => ({ ok: false, status: 500 }));
    await expect(pf(failing).createIntent(intentInput({ method: 'card' }))).rejects.toThrow(/HTTP 500/);
    const { fetchImpl: invalid } = fakeFetch(() => ({ ok: true, json: {} }));
    await expect(pf(invalid).createIntent(intentInput({ method: 'card' }))).rejects.toThrow(/Respuesta inválida/);
  });

  it('parseWebhook mapea estados approved/declined/expired/refunded/chargeback', async () => {
    const sign = (raw: string) => hmacHex('s3cret-test', raw);
    const provider = pf(fakeFetch(() => ({ ok: true })).fetchImpl);
    const rawFor = (status: string, extra: Record<string, unknown> = {}) =>
      JSON.stringify({
        event_id: `pfevt_${status}`,
        status,
        transaction_id: 'tx_1',
        order_id: INTENT_ID,
        amount: 101,
        currency: 'USD',
        method: 'card',
        ...extra,
      });

    const approved = rawFor('approved');
    const event = await provider.parseWebhook({
      rawBody: approved,
      headers: { 'x-pf-signature': sign(approved) },
    });
    expect(event).toMatchObject({
      provider: 'paguelofacil',
      eventId: 'pfevt_approved',
      type: 'payment.succeeded',
      payment: { providerRef: 'tx_1', amountCents: 10_100, method: 'card' },
    });
    for (const [status, type] of [
      ['declined', 'payment.failed'],
      ['expired', 'payment.expired'],
      ['refunded', 'refund.succeeded'],
      ['chargeback', 'chargeback.created'],
      ['raro', 'unknown'],
    ] as const) {
      const raw = rawFor(status, { method: 'ach' });
      const parsed = await provider.parseWebhook({ rawBody: raw, headers: { 'x-pf-signature': sign(raw) } });
      expect(parsed.type).toBe(type);
    }
    const noPayment = JSON.stringify({ event_id: 'pfevt_np', status: 'expired' });
    expect(
      (await provider.parseWebhook({ rawBody: noPayment, headers: { 'x-pf-signature': sign(noPayment) } })).payment,
    ).toBeNull();

    await expect(
      provider.parseWebhook({ rawBody: approved, headers: { 'x-pf-signature': 'zz' } }),
    ).rejects.toThrow(WebhookSignatureError);
    const badJson = '{';
    await expect(
      provider.parseWebhook({ rawBody: badJson, headers: { 'x-pf-signature': sign(badJson) } }),
    ).rejects.toThrow(WebhookSignatureError);
    const noId = JSON.stringify({ status: 'approved' });
    await expect(
      provider.parseWebhook({ rawBody: noId, headers: { 'x-pf-signature': sign(noId) } }),
    ).rejects.toThrow(/event_id/);
  });

  it('refund mapea estados y propaga errores', async () => {
    const { fetchImpl } = fakeFetch(() => ({ ok: true, json: { refund_id: 'pfrf_1', status: 'approved' } }));
    await expect(pf(fetchImpl).refund('tx_1', 10_100)).resolves.toEqual({
      providerRef: 'tx_1',
      refundRef: 'pfrf_1',
      amountCents: 10_100,
      status: 'succeeded',
    });
    const { fetchImpl: pending } = fakeFetch(() => ({ ok: true, json: { status: 'pending' } }));
    await expect(pf(pending).refund('tx_1', 100)).resolves.toMatchObject({ status: 'pending' });
    const { fetchImpl: failed } = fakeFetch(() => ({ ok: false, status: 409 }));
    await expect(pf(failed).refund('tx_1', 100)).rejects.toThrow(/HTTP 409/);
  });
});

describe('registro de proveedores y utilidades compartidas', () => {
  it('convierte montos y centavos sin float', () => {
    expect(centsToDecimalString(10_100)).toBe('101.00');
    expect(centsToDecimalString(5)).toBe('0.05');
    expect(centsToDecimalString(-1_250)).toBe('-12.50');
    expect(providerAmountToCents('101.00')).toBe(10_100);
    expect(providerAmountToCents(101)).toBe(10_100);
    expect(providerAmountToCents('1,234.5')).toBe(123_450);
    expect(() => providerAmountToCents('abc')).toThrow(/Monto inválido/);
    expect(() => providerAmountToCents(-3)).toThrow(/Monto inválido/);
    expect(verifyHmacHex('nohex', 's', 'b')).toBe(false);
    expect(verifyHmacHex(hmacHex('s', 'b'), 's', 'b')).toBe(true);
    expect(verifyHmacHex(hmacHex('s', 'b'), 'otro', 'b')).toBe(false);
  });

  it('lee configuración Yappy/PagueloFácil desde variables de entorno', () => {
    expect(yappyConfigFromEnv({})).toBeNull();
    expect(
      yappyConfigFromEnv({ YAPPY_MERCHANT_ID: 'm', YAPPY_SECRET: 's', YAPPY_API_URL: 'https://y.test/' }),
    ).toEqual({ merchantId: 'm', secret: 's', apiUrl: 'https://y.test' });
    expect(paguelofacilConfigFromEnv({})).toBeNull();
    expect(
      paguelofacilConfigFromEnv({
        PAGUELOFACIL_MERCHANT_ID: 'm',
        PAGUELOFACIL_SECRET: 's',
        PAGUELOFACIL_API_URL: 'https://p.test',
      }),
    ).toEqual({ merchantId: 'm', secret: 's', apiUrl: 'https://p.test' });
  });

  it('resuelve proveedor por entorno y bloquea mock en producción', () => {
    expect(isMockPaymentsAllowed({ NODE_ENV: 'development' })).toBe(true);
    expect(isMockPaymentsAllowed({ NODE_ENV: 'production' })).toBe(false);
    expect(isMockPaymentsAllowed({ NODE_ENV: 'production', ALLOW_MOCK_PAYMENTS: '1' })).toBe(true);

    expect(defaultProviderId({ NODE_ENV: 'development' })).toBe('mock');
    expect(defaultProviderId({ NODE_ENV: 'production' })).toBeNull();
    expect(
      defaultProviderId({
        NODE_ENV: 'production',
        YAPPY_MERCHANT_ID: 'm',
        YAPPY_SECRET: 's',
        YAPPY_API_URL: 'https://y.test',
      }),
    ).toBe('yappy');
    expect(
      defaultProviderId({
        NODE_ENV: 'production',
        PAGUELOFACIL_MERCHANT_ID: 'm',
        PAGUELOFACIL_SECRET: 's',
        PAGUELOFACIL_API_URL: 'https://p.test',
        PAYMENTS_PROVIDER: 'paguelofacil',
      }),
    ).toBe('paguelofacil');
    expect(defaultProviderId({ PAYMENTS_PROVIDER: 'inexistente' })).toBeNull();

    const mock = getProvider('mock', { env: { NODE_ENV: 'development' } });
    expect(mock.id).toBe('mock');
    expect(() => getProvider('mock', { env: { NODE_ENV: 'production' } })).toThrow(
      ProviderNotConfiguredError,
    );
    expect(() => getProvider('yappy', { env: {} })).toThrow(ProviderNotConfiguredError);
    expect(() => getProvider('paguelofacil', { env: {} })).toThrow(ProviderNotConfiguredError);
    expect(() => getProvider('otro', { env: {} })).toThrow(ProviderNotConfiguredError);
    expect(() => resolveProvider(null, { env: { NODE_ENV: 'production' } })).toThrow(
      ProviderNotConfiguredError,
    );

    const yappy = resolveProvider('yappy', {
      env: { YAPPY_MERCHANT_ID: 'm', YAPPY_SECRET: 's', YAPPY_API_URL: 'https://y.test' },
    });
    expect(yappy.id).toBe('yappy');
    const all: PaymentProvider[] = [mock, yappy];
    expect(all.map((provider) => provider.id)).toEqual(['mock', 'yappy']);
  });
});
