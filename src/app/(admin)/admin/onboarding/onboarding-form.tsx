'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { parsePercentToBps } from '@/modules/communities/import';

const PROVINCES = [
  'Panamá',
  'Panamá Oeste',
  'Colón',
  'Chiriquí',
  'Coclé',
  'Herrera',
  'Los Santos',
  'Veraguas',
  'Bocas del Toro',
  'Darién',
];

export function OnboardingForm() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [province, setProvince] = useState('Panamá');
  const [currency, setCurrency] = useState<'USD' | 'PAB'>('USD');
  const [dueDay, setDueDay] = useState('5');
  const [lateFeePct, setLateFeePct] = useState('0');
  const [reservePct, setReservePct] = useState('1');
  const [contactName, setContactName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!isSupabaseConfigured()) {
      setError('Supabase no está configurado en este entorno. Revisa .env.local.');
      return;
    }

    let lateFeeBps: number;
    let reserveRateBps: number;
    try {
      lateFeeBps = parsePercentToBps(lateFeePct || '0');
      reserveRateBps = parsePercentToBps(reservePct || '1');
    } catch (parseError) {
      setError(parseError instanceof Error ? parseError.message : 'Porcentaje inválido');
      return;
    }
    if (lateFeeBps > 2_000) {
      setError('La mora no puede superar el 20 % (Ley 284 de 2022).');
      return;
    }
    if (reserveRateBps < 100) {
      setError('El Fondo para Imprevistos debe ser al menos 1 % (Ley 284 de 2022).');
      return;
    }

    setLoading(true);
    try {
      const response = await fetch('/api/communities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          province,
          currency,
          due_day: Number(dueDay),
          late_fee_bps: lateFeeBps,
          reserve_rate_bps: reserveRateBps,
          contact_name: contactName || null,
        }),
      });
      const payload = (await response.json()) as {
        community_id?: string;
        error?: { message?: string };
      };
      if (!response.ok || !payload.community_id) {
        setError(payload.error?.message ?? 'No se pudo crear la comunidad');
        return;
      }
      router.push(`/admin/${payload.community_id}/estructura`);
      router.refresh();
    } catch {
      setError('No se pudo crear la comunidad. Intenta nuevamente.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
      <div>
        <Label htmlFor="ph-name">Nombre de la PH</Label>
        <Input
          id="ph-name"
          name="name"
          required
          minLength={3}
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="PH Costa del Saber"
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="ph-province">Provincia</Label>
          <select
            id="ph-province"
            name="province"
            value={province}
            onChange={(event) => setProvince(event.target.value)}
            className="h-11 w-full rounded-md border border-line bg-background/60 px-3 text-sm text-foreground focus-visible:border-primary"
          >
            {PROVINCES.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="ph-currency">Moneda</Label>
          <select
            id="ph-currency"
            name="currency"
            value={currency}
            onChange={(event) => setCurrency(event.target.value as 'USD' | 'PAB')}
            className="h-11 w-full rounded-md border border-line bg-background/60 px-3 text-sm text-foreground focus-visible:border-primary"
          >
            <option value="USD">USD (dólar)</option>
            <option value="PAB">PAB (balboa)</option>
          </select>
        </div>
        <div>
          <Label htmlFor="ph-due-day">Día de vencimiento (1–28)</Label>
          <Input
            id="ph-due-day"
            name="due_day"
            type="number"
            min={1}
            max={28}
            required
            value={dueDay}
            onChange={(event) => setDueDay(event.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="ph-contact">Persona de contacto (opcional)</Label>
          <Input
            id="ph-contact"
            name="contact_name"
            value={contactName}
            onChange={(event) => setContactName(event.target.value)}
            placeholder="Ana Ríos"
          />
        </div>
        <div>
          <Label htmlFor="ph-late-fee">Recargo por mora (% · máx. 20 %)</Label>
          <Input
            id="ph-late-fee"
            name="late_fee_pct"
            inputMode="decimal"
            value={lateFeePct}
            onChange={(event) => setLateFeePct(event.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="ph-reserve">Fondo para Imprevistos (% · mín. 1 %)</Label>
          <Input
            id="ph-reserve"
            name="reserve_pct"
            inputMode="decimal"
            value={reservePct}
            onChange={(event) => setReservePct(event.target.value)}
          />
        </div>
      </div>
      {error ? (
        <p role="alert" className="rounded-md border border-coral/40 bg-coral/10 px-3 py-2 text-xs text-coral">
          {error}
        </p>
      ) : null}
      <Button type="submit" disabled={loading} data-testid="onboarding-submit">
        {loading ? 'Creando…' : 'Crear PH y continuar'}
      </Button>
      <p className="text-xs text-muted">
        La Ley 284 de 2022 limita el recargo por mora al 20 % y exige un Fondo para Imprevistos de
        al menos 1 % de los ingresos anuales.
      </p>
    </form>
  );
}
