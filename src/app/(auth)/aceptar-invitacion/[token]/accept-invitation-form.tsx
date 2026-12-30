'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { isResidentRole } from '@/modules/communities/members';

export function AcceptInvitationForm({
  token,
  defaultName,
}: {
  token: string;
  defaultName: string;
}) {
  const router = useRouter();
  const [fullName, setFullName] = useState(defaultName);
  const [terms, setTerms] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const response = await fetch(`/api/invitations/${token}/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accept_terms: terms, full_name: fullName.trim() || null }),
      });
      const payload = (await response.json()) as {
        community_id?: string;
        role?: string;
        error?: { message?: string };
      };
      if (!response.ok || !payload.community_id) {
        setError(payload.error?.message ?? 'No se pudo aceptar la invitación');
        return;
      }
      const destination =
        payload.role && isResidentRole(payload.role)
          ? `/mi-espacio/${payload.community_id}`
          : `/admin/${payload.community_id}/estructura`;
      router.push(destination);
      router.refresh();
    } catch {
      setError('No se pudo aceptar la invitación. Intenta nuevamente.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
      <div>
        <Label htmlFor="accept-name">Tu nombre</Label>
        <Input
          id="accept-name"
          data-testid="accept-name"
          value={fullName}
          onChange={(event) => setFullName(event.target.value)}
          placeholder="Nombre y apellido"
        />
      </div>
      <label className="flex items-start gap-2 text-xs leading-relaxed text-muted">
        <input
          type="checkbox"
          checked={terms}
          onChange={(event) => setTerms(event.target.checked)}
          className="mt-0.5 h-4 w-4 accent-[#35c7ee]"
          data-testid="accept-terms"
        />
        <span>
          Acepto los términos de uso y la política de privacidad de Noova PH (Ley 81 de 2019 sobre
          protección de datos personales).
        </span>
      </label>
      {error ? (
        <p role="alert" className="rounded-md border border-coral/40 bg-coral/10 px-3 py-2 text-xs text-coral">
          {error}
        </p>
      ) : null}
      <Button type="submit" className="w-full" disabled={busy || !terms} data-testid="accept-submit">
        {busy ? 'Aceptando…' : 'Aceptar invitación'}
      </Button>
    </form>
  );
}
