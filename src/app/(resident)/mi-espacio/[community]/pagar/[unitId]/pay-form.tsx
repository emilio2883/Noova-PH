'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { formatCents, parseCents, type Currency } from '@/lib/money';
import { METHOD_LABELS, ONLINE_METHODS, type OnlineMethod } from '@/modules/payments/fees';

type ApiErrorBody = { error?: { message?: string } };

export function PayForm({
  unitId,
  currency,
  totalCents,
}: {
  unitId: string;
  currency: Currency;
  totalCents: number;
}) {
  const [amount, setAmount] = useState(() => (totalCents / 100).toFixed(2));
  const [method, setMethod] = useState<OnlineMethod>('yappy');
  const [feePayer, setFeePayer] = useState<'community' | 'resident'>('community');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    let amountCents: number;
    try {
      amountCents = parseCents(amount);
    } catch (parseError) {
      setError(parseError instanceof Error ? parseError.message : 'Monto inválido');
      return;
    }
    setBusy(true);
    try {
      const response = await fetch('/api/payments/intents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          unit_id: unitId,
          amount_cents: amountCents,
          method,
          fee_payer: feePayer,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        checkout_url?: string;
        intent?: { id?: string };
      } & ApiErrorBody;
      if (!response.ok) {
        setError(data.error?.message ?? 'No se pudo crear el intento de pago');
        return;
      }
      const target = data.checkout_url ?? (data.intent?.id ? `/pagar/${data.intent.id}` : null);
      if (!target) {
        setError('El PSP no devolvió un enlace de pago');
        return;
      }
      window.location.href = target;
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="mt-5 space-y-4 rounded-lg border border-line bg-surface/40 px-4 py-4"
      onSubmit={submit}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="pay-amount">Monto a pagar ({currency === 'PAB' ? 'B/.' : 'US$'})</Label>
          <Input
            id="pay-amount"
            data-testid="pay-amount-input"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            inputMode="decimal"
            required
          />
          <p className="mt-1 text-xs text-muted">
            Puedes pagar el total o un monto parcial; se aplica a los cargos más antiguos primero.
          </p>
        </div>
        <div>
          <Label htmlFor="pay-method">Método de pago</Label>
          <select
            id="pay-method"
            data-testid="pay-method-select"
            className="mt-1 w-full rounded-md border border-line bg-surface px-2.5 py-2 text-sm text-foreground"
            value={method}
            onChange={(event) => setMethod(event.target.value as OnlineMethod)}
          >
            {ONLINE_METHODS.map((option) => (
              <option key={option} value={option}>
                {METHOD_LABELS[option]}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div>
        <Label htmlFor="pay-fee-payer">¿Quién paga la comisión del PSP?</Label>
        <select
          id="pay-fee-payer"
          data-testid="pay-fee-payer-select"
          className="mt-1 w-full rounded-md border border-line bg-surface px-2.5 py-2 text-sm text-foreground"
          value={feePayer}
          onChange={(event) => setFeePayer(event.target.value as 'community' | 'resident')}
        >
          <option value="community">La comunidad absorbe la comisión</option>
          <option value="resident">Yo pago la comisión</option>
        </select>
        <p className="mt-1 text-xs text-muted">
          La comisión exacta y el total se muestran en el checkout antes de pagar.
        </p>
      </div>
      <Button type="submit" data-testid="pay-submit" disabled={busy}>
        {busy ? 'Generando enlace…' : `Generar enlace de pago · ${formatCents(totalCents, currency)}`}
      </Button>
      {error ? (
        <p className="text-sm text-coral" data-testid="pay-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}
