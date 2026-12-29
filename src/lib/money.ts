/**
 * Dinero exacto: todo importe se representa en centavos enteros (nunca float).
 * Los porcentajes/tasas se expresan en puntos base (bps, 10000 = 100 %).
 * Fundamento: constitución Art. II.
 */

export type Currency = 'USD' | 'PAB';

export const BPS_DENOMINATOR = 10_000;
export const MAX_LATE_FEE_BPS = 2_000; // Ley 284 de 2022, art. 28: recargo máximo 20 %

const CURRENCY_SYMBOL: Record<Currency, string> = { USD: 'US$', PAB: 'B/.' };

/** Valida que un monto sea un entero seguro de centavos no negativo. */
export function assertCents(value: number, label = 'amount_cents'): void {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${label} debe ser un entero seguro en centavos (recibido: ${value})`);
  }
  if (value < 0) {
    throw new RangeError(`${label} no puede ser negativo (recibido: ${value})`);
  }
}

/** Valida una tasa en puntos base (0..10000 salvo que se permita > 100 %). */
export function assertBps(value: number, label = 'bps', allowOver100 = false): void {
  if (!Number.isSafeInteger(value) || value < 0 || (!allowOver100 && value > BPS_DENOMINATOR)) {
    throw new RangeError(`${label} debe ser un entero entre 0 y ${BPS_DENOMINATOR} (recibido: ${value})`);
  }
}

/** Convierte un texto decimal ("1,234.56" o "1234.5") a centavos sin usar float. */
export function parseCents(input: string): number {
  const normalized = input.trim().replace(/,/g, '');
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(normalized);
  if (!match) {
    throw new RangeError(`Monto inválido: "${input}" (use hasta 2 decimales, sin signo)`);
  }
  const whole = Number(match[1]);
  const fraction = (match[2] ?? '').padEnd(2, '0');
  const cents = whole * 100 + Number(fraction);
  if (!Number.isSafeInteger(cents)) {
    throw new RangeError(`Monto fuera de rango: "${input}"`);
  }
  return cents;
}

function formatMagnitude(cents: number): string {
  const whole = Math.floor(cents / 100);
  const fraction = String(cents % 100).padStart(2, '0');
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${grouped}.${fraction}`;
}

/** Formatea centavos como "B/. 1,234.56" o "US$ 1,234.56" (acepta saldos negativos). */
export function formatCents(cents: number, currency: Currency = 'USD'): string {
  if (!Number.isSafeInteger(cents)) {
    throw new RangeError(`Monto inválido para formatear: ${cents}`);
  }
  const symbol = CURRENCY_SYMBOL[currency];
  const sign = cents < 0 ? '-' : '';
  return `${sign}${symbol} ${formatMagnitude(Math.abs(cents))}`;
}

/** Aplica una tasa en bps sobre un monto en centavos (redondeo half-up). */
export function applyBps(amountCents: number, bps: number): number {
  assertCents(amountCents);
  assertBps(bps, 'bps', true);
  return Math.round((amountCents * bps) / BPS_DENOMINATOR);
}

/**
 * Reparte un total en centavos según pesos en bps que deben sumar 10000.
 * Método del mayor residuo: la suma de las partes siempre es exactamente el total.
 */
export function allocateByWeights(totalCents: number, weightsBps: readonly number[]): number[] {
  assertCents(totalCents, 'total_cents');
  if (weightsBps.length === 0) {
    throw new RangeError('Se requiere al menos un peso para repartir');
  }
  let weightSum = 0;
  for (const weight of weightsBps) {
    assertBps(weight, 'peso');
    weightSum += weight;
  }
  if (weightSum !== BPS_DENOMINATOR) {
    throw new RangeError(`Los pesos deben sumar ${BPS_DENOMINATOR} bps (suman ${weightSum})`);
  }

  const base = weightsBps.map((weight) => Math.floor((totalCents * weight) / BPS_DENOMINATOR));
  const remainders = weightsBps.map((weight) => ({ weight, remainder: (totalCents * weight) % BPS_DENOMINATOR }));
  let leftover = totalCents - base.reduce((sum, part) => sum + part, 0);

  const order = remainders
    .map((item, index) => ({ ...item, index }))
    .sort((a, b) => b.remainder - a.remainder || b.weight - a.weight || a.index - b.index);

  const result = [...base];
  for (let i = 0; leftover > 0 && i < order.length; i += 1) {
    const target = order[i];
    if (!target) break;
    const current = result[target.index] ?? 0;
    result[target.index] = current + 1;
    leftover -= 1;
  }

  // Verificación de invariante: nunca se pierde ni se crea un centavo.
  if (leftover !== 0 || result.reduce((sum, part) => sum + part, 0) !== totalCents) {
    throw new Error('Invariante de reparto violada');
  }
  return result;
}
