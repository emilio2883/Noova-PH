import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { isAdminRole } from '@/modules/communities/members';

export const dynamic = 'force-dynamic';

type MembershipRow = {
  role: string;
  communities: { id: string; name: string; currency: string; status: string } | null;
};

export default async function AdminHomePage() {
  const configured = isSupabaseConfigured();
  let communities: Array<{ id: string; name: string; role: string; currency: string; status: string }> = [];

  if (configured) {
    const supabase = await createSupabaseServerClient();
    if (supabase) {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (user) {
        const { data } = await supabase
          .from('memberships')
          .select('role, communities(id, name, currency, status)')
          .eq('status', 'active');
        communities = ((data ?? []) as unknown as MembershipRow[])
          .filter(
            (row): row is MembershipRow & { communities: NonNullable<MembershipRow['communities']> } =>
              row.communities !== null,
          )
          .map((row) => ({
            id: row.communities.id,
            name: row.communities.name,
            currency: row.communities.currency,
            status: row.communities.status,
            role: row.role,
          }));
      }
    }
  }

  return (
    <div className="mx-auto max-w-3xl">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">Administración</p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">Tus comunidades</h1>
      <p className="mt-2 text-sm text-muted">
        Crea una nueva propiedad horizontal o entra a una comunidad donde ya tienes membresía.
      </p>

      <div className="mt-6 flex flex-wrap gap-3">
        <Link href="/admin/onboarding">
          <Button>Crear nueva PH</Button>
        </Link>
      </div>

      {!configured ? (
        <Card className="mt-6">
          <CardTitle>Modo demostración</CardTitle>
          <CardDescription>
            Supabase no está configurado en este entorno, así que no hay comunidades reales. Puedes
            ver el panel de demostración con la estructura vacía.
          </CardDescription>
          <Link
            href="/admin/demo/dashboard"
            className="mt-4 inline-block text-sm font-semibold text-primary hover:underline"
          >
            Abrir panel de demostración →
          </Link>
        </Card>
      ) : communities.length === 0 ? (
        <Card className="mt-6">
          <CardTitle>Aún no tienes comunidades</CardTitle>
          <CardDescription>
            Completa el asistente de alta para crear tu primera PH con torres, unidades y
            coeficientes.
          </CardDescription>
        </Card>
      ) : (
        <ul className="mt-6 space-y-3">
          {communities.map((community) => (
            <li key={`${community.id}-${community.role}`}>
              <Card className="flex items-center justify-between gap-4">
                <div>
                  <CardTitle>{community.name}</CardTitle>
                  <CardDescription>
                    Rol: {community.role} · Moneda: {community.currency} · Estado: {community.status}
                  </CardDescription>
                </div>
                <Link
                  href={
                    isAdminRole(community.role)
                      ? `/admin/${community.id}/dashboard`
                      : `/mi-espacio/${community.id}`
                  }
                  className="whitespace-nowrap text-sm font-semibold text-primary hover:underline"
                >
                  {isAdminRole(community.role) ? 'Abrir panel →' : 'Mi espacio →'}
                </Link>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
