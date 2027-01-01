'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import type { CommunityPerson } from '@/lib/api/community-data';

type UnitOption = { id: string; code: string; tower_name: string | null };

const ROLE_LABELS: Record<string, string> = {
  owner: 'Propietario',
  tenant: 'Inquilino',
  board_member: 'Junta directiva',
  staff: 'Staff',
  admin: 'Administrador',
  security: 'Seguridad',
};

const ROLE_OPTIONS = ['owner', 'tenant', 'board_member', 'staff', 'admin', 'security'] as const;

type InviteResult = { url: string; role: string; email: string | null };

export function PeopleManager({
  communityId,
  communityName,
  people,
  units,
  role,
  canEdit,
}: {
  communityId: string;
  communityName: string;
  people: CommunityPerson[];
  units: UnitOption[];
  role: string;
  canEdit: boolean;
}) {
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [inviteRole, setInviteRole] = useState<string>('owner');
  const [unitId, setUnitId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inviteResult, setInviteResult] = useState<InviteResult | null>(null);
  const [copied, setCopied] = useState(false);

  const needsUnit = inviteRole === 'owner' || inviteRole === 'tenant';

  async function handleInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setCopied(false);
    setBusy(true);
    try {
      const response = await fetch(`/api/communities/${communityId}/invitations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim() || null,
          phone: phone.trim() || null,
          role: inviteRole,
          unit_id: needsUnit ? unitId || null : null,
        }),
      });
      const payload = (await response.json()) as {
        url?: string;
        invitation?: { role: string; email: string | null };
        error?: { message?: string };
      };
      if (!response.ok || !payload.url) {
        setError(payload.error?.message ?? 'No se pudo crear la invitación');
        return;
      }
      setInviteResult({
        url: payload.url,
        role: payload.invitation?.role ?? inviteRole,
        email: payload.invitation?.email ?? null,
      });
      setEmail('');
      setPhone('');
    } catch {
      setError('No se pudo crear la invitación. Intenta nuevamente.');
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    if (!inviteResult) return;
    try {
      await navigator.clipboard.writeText(inviteResult.url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
        Personas e invitaciones
      </p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">{communityName}</h1>
      <p className="mt-2 text-sm text-muted">
        Invita propietarios, inquilinos o miembros de junta con un enlace de un solo uso que expira
        en 7 días. Cada invitación queda vinculada a su unidad cuando corresponde.
      </p>

      {!canEdit ? (
        <p className="mt-5 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-warn">
          Tu rol ({role}) es de solo lectura. Solo administración o staff pueden invitar personas.
        </p>
      ) : null}

      {canEdit ? (
        <Card className="mt-6">
          <CardTitle>Invitar persona</CardTitle>
          <CardDescription>
            Usa correo o teléfono (WhatsApp). Propietario e inquilino requieren elegir una unidad.
          </CardDescription>
          <form onSubmit={handleInvite} className="mt-4 grid gap-3 sm:grid-cols-2" noValidate>
            <div>
              <Label htmlFor="invite-email">Correo</Label>
              <Input
                id="invite-email"
                data-testid="invite-email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="persona@correo.com"
              />
            </div>
            <div>
              <Label htmlFor="invite-phone">Teléfono (opcional)</Label>
              <Input
                id="invite-phone"
                data-testid="invite-phone"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                placeholder="+507 6000-0000"
              />
            </div>
            <div>
              <Label htmlFor="invite-role">Rol</Label>
              <select
                id="invite-role"
                data-testid="invite-role"
                value={inviteRole}
                onChange={(event) => setInviteRole(event.target.value)}
                className="h-11 w-full rounded-md border border-line bg-background/60 px-3 text-sm text-foreground focus-visible:border-primary"
              >
                {ROLE_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {ROLE_LABELS[option] ?? option}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="invite-unit">Unidad {needsUnit ? '' : '(no aplica)'}</Label>
              <select
                id="invite-unit"
                data-testid="invite-unit"
                value={unitId}
                onChange={(event) => setUnitId(event.target.value)}
                disabled={!needsUnit}
                className="h-11 w-full rounded-md border border-line bg-background/60 px-3 text-sm text-foreground focus-visible:border-primary disabled:opacity-50"
              >
                <option value="">{units.length === 0 ? 'No hay unidades' : 'Selecciona una unidad'}</option>
                {units.map((unit) => (
                  <option key={unit.id} value={unit.id}>
                    {unit.code}
                    {unit.tower_name ? ` · ${unit.tower_name}` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <Button type="submit" disabled={busy || (!email.trim() && !phone.trim())} data-testid="invite-submit">
                {busy ? 'Creando…' : 'Crear invitación'}
              </Button>
            </div>
          </form>
          {error ? (
            <p role="alert" className="mt-3 rounded-md border border-coral/40 bg-coral/10 px-3 py-2 text-xs text-coral">
              {error}
            </p>
          ) : null}
          {inviteResult ? (
            <div className="mt-4 rounded-md border border-mint/40 bg-mint/10 p-3">
              <p className="text-xs text-mint">
                Invitación lista ({ROLE_LABELS[inviteResult.role] ?? inviteResult.role}
                {inviteResult.email ? ` · ${inviteResult.email}` : ''}). Comparte este enlace de un
                solo uso:
              </p>
              <p className="mt-2 break-all font-mono text-[11px] text-foreground" data-testid="invite-link">
                {inviteResult.url}
              </p>
              <Button type="button" variant="outline" size="sm" className="mt-2" onClick={copyLink}>
                {copied ? 'Copiado ✓' : 'Copiar enlace'}
              </Button>
            </div>
          ) : null}
        </Card>
      ) : null}

      <Card className="mt-4">
        <CardTitle>Personas ({people.length})</CardTitle>
        {people.length === 0 ? (
          <CardDescription className="mt-2">
            Aún no hay personas. Al importar un CSV con propietarios o aceptar una invitación,
            aparecerán aquí con sus roles y unidades.
          </CardDescription>
        ) : (
          <div className="mt-4 overflow-x-auto" tabIndex={0}>
            <table className="w-full text-left text-sm" data-testid="people-table">
              <thead className="text-[11px] uppercase tracking-wide text-muted">
                <tr>
                  <th className="pb-2 pr-3 font-semibold">Nombre</th>
                  <th className="pb-2 pr-3 font-semibold">Contacto</th>
                  <th className="pb-2 pr-3 font-semibold">Roles</th>
                  <th className="pb-2 pr-3 font-semibold">Unidades</th>
                </tr>
              </thead>
              <tbody>
                {people.map((person) => (
                  <tr key={person.id} className="border-t border-line align-top">
                    <td className="py-2 pr-3 font-semibold">{person.full_name}</td>
                    <td className="py-2 pr-3 text-xs text-muted">
                      {person.email ?? '—'}
                      {person.phone_e164 ? <span className="block">{person.phone_e164}</span> : null}
                    </td>
                    <td className="py-2 pr-3 text-xs">
                      {person.memberships.map((membership) => (
                        <span
                          key={membership.id}
                          className="mr-1 inline-block rounded-full border border-line px-2 py-0.5 text-muted"
                        >
                          {ROLE_LABELS[membership.role] ?? membership.role}
                          {membership.status !== 'active' ? ` · ${membership.status}` : ''}
                        </span>
                      ))}
                    </td>
                    <td className="py-2 pr-3 text-xs text-muted">
                      {person.units.length === 0
                        ? '—'
                        : person.units
                            .map((unit) => `${unit.code ?? unit.unit_id} (${unit.kind})`)
                            .join(', ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
