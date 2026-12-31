'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';

/** Botón del checkout simulado: dispara el webhook firmado del MockProvider. */
export function SimulatePayButton({ intentId }: { intentId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pay() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/payments/intents/${intentId}/simulate`, {
        method: 'POST',
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!response.ok) {
        setError(data.error?.message ?? 'No se pudo completar el pago simulado');
        return;
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4">
      <Button type="button" data-testid="mock-pay-submit" onClick={pay} disabled={busy}>
        {busy ? 'Procesando pago…' : 'Pagar ahora (simulado)'}
      </Button>
      {error ? (
        <p className="mt-2 text-sm text-coral" data-testid="mock-pay-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
