import { createHmac, timingSafeEqual } from 'node:crypto';
import { DomainValidationError } from '@/lib/errors';
import { parseCents } from '@/lib/money';

/** Centavos → "101.00" sin usar float. */
export function centsToDecimalString(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** Monto del PSP (balboas como texto o número) → centavos enteros. */
export function providerAmountToCents(value: string | number | null | undefined): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) {
      throw new DomainValidationError('amount', 'Monto inválido del PSP');
    }
    return parseCents(value.toFixed(2));
  }
  const clean = String(value ?? '').trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) {
    throw new DomainValidationError('amount', `Monto inválido del PSP: ${value}`);
  }
  return parseCents(clean);
}

export function hmacHex(secret: string, body: string): string {
  return createHmac('sha256', secret).update(body, 'utf8').digest('hex');
}

export function verifyHmacHex(signature: string, secret: string, body: string): boolean {
  if (!/^[0-9a-f]+$/i.test(signature)) return false;
  const expected = hmacHex(secret, body);
  if (signature.length !== expected.length) return false;
  try {
    return timingSafeEqual(Buffer.from(signature.toLowerCase(), 'hex'), Buffer.from(expected, 'hex'));
  } catch {
    return false;
  }
}

/** fetch global con firma compatible con FetchLike. */
export async function defaultFetch(
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
): Promise<{ ok: boolean; status: number; json(): Promise<unknown> }> {
  const response = await fetch(url, init);
  return { ok: response.ok, status: response.status, json: () => response.json() as Promise<unknown> };
}
