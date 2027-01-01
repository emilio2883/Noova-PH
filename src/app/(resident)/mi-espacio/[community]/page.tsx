import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';
import { formatCents, type Currency } from '@/lib/money';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { PrivacyActions } from './privacy-actions';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type UnitRow = { id: string; code: string; tower: { name: string } | null };

function DemoResident({ community }: { community: string }) {
  return (
    <main className="mx-auto max-w-md px-5 py-10">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
        Mi espacio · {community}
      </p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">Hola residente</h1>
      <p className="mt-2 text-sm text-muted">
        Modo demostración: cuando Supabase esté configurado verás aquí tus unidades, tu saldo y tu
        estado de cuenta.
      </p>
      <Card className="mt-6">
        <CardTitle>Saldo pendiente</CardTitle>
        <CardDescription>Sin cargos registrados</CardDescription>
        <p className="mt-3 text-4xl font-bold tabular-nums tracking-tight">—</p>
      </Card>
    </main>
  );
}

export default async function ResidentHomePage({
  params,
}: {
  params: Promise<{ community: string }>;
}) {
  const { community } = await params;

  if (!isSupabaseConfigured() || !UUID_RE.test(community)) {
    return <DemoResident community={community} />;
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) return <DemoResident community={community} />;

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/mi-espacio/${community}`)}`);

  const { data: communityData } = await supabase
    .from('communities')
    .select('name, currency')
    .eq('id', community)
    .maybeSingle();

  if (!communityData) {
    return (
      <main className="mx-auto max-w-md px-5 py-10">
        <h1 className="font-serif text-3xl tracking-tight">Mi espacio</h1>
        <p className="mt-2 text-sm text-muted">No tienes acceso a esta comunidad.</p>
        <Link href="/admin" className="mt-4 inline-block text-sm font-semibold text-primary hover:underline">
          Ir a mis comunidades →
        </Link>
      </main>
    );
  }

  const communityRow = communityData as unknown as { name: string; currency: string };
  const currency: Currency = communityRow.currency === 'PAB' ? 'PAB' : 'USD';

  // RLS de `units`: un propietario/inquilino solo ve sus unidades; el staff ve todas.
  const { data: unitsData } = await supabase
    .from('units')
    .select('id, code, tower:towers(name)')
    .eq('community_id', community)
    .eq('status', 'active')
    .order('code');
  const units = (unitsData ?? []) as unknown as UnitRow[];

  const balances = new Map<string, number>();
  if (units.length > 0) {
    const { data: balanceRows } = await supabase
      .from('unit_balances')
      .select('unit_id, balance_cents')
      .eq('community_id', community)
      .in('unit_id', units.map((unit) => unit.id));
    for (const row of (balanceRows ?? []) as Array<{ unit_id: string; balance_cents: number | string }>) {
      balances.set(row.unit_id, Number(row.balance_cents));
    }
  }

  return (
    <main className="mx-auto max-w-md px-5 py-10">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
        Mi espacio · {communityRow.name}
      </p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">Hola residente</h1>
      <p className="mt-2 text-sm text-muted">
        Este es el saldo de tus unidades y el acceso a tu estado de cuenta.
      </p>

      {units.length === 0 ? (
        <Card className="mt-6">
          <CardTitle>Sin unidades vinculadas</CardTitle>
          <CardDescription>
            Cuando la administración te invite y aceptes la invitación, tu unidad aparecerá aquí.
          </CardDescription>
        </Card>
      ) : (
        units.map((unit) => {
          const balance = balances.get(unit.id) ?? 0;
          return (
            <Card key={unit.id} className="mt-4" data-testid="resident-unit-card">
              <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
                {unit.tower?.name ?? 'Unidad'} · {unit.code}
              </p>
              <CardTitle className="mt-1">Saldo pendiente</CardTitle>
              <p
                className="mt-2 text-3xl font-bold tabular-nums tracking-tight"
                data-testid="resident-unit-balance"
              >
                {formatCents(balance, currency)}
              </p>
              <p className="mt-1 text-xs text-muted">
                {balance > 0 ? 'Monto adeudado según el libro mayor.' : 'Al día o a favor.'}
              </p>
              <div className="mt-3 flex flex-wrap gap-4 text-sm">
                <Link
                  href={`/mi-espacio/${community}/pagar/${unit.id}`}
                  className="font-semibold text-primary hover:underline"
                  data-testid="resident-pay-link"
                >
                  Pagar en línea →
                </Link>
                <Link
                  href={`/mi-espacio/${community}/unidad/${unit.id}`}
                  className="font-semibold text-primary hover:underline"
                  data-testid="resident-statement-link"
                >
                  Ver estado de cuenta →
                </Link>
                <a
                  href={`/api/units/${unit.id}/statement.pdf`}
                  className="font-semibold text-primary hover:underline"
                  data-testid="resident-pdf-link"
                >
                  Descargar PDF
                </a>
              </div>
            </Card>
          );
        })
      )}

      <Card className="mt-4">
        <CardTitle>Asistente Noova</CardTitle>
        <CardDescription>
          Pregunta por tu saldo, pide un enlace de pago, reserva un área común o reporta un
          problema. Disponible 24/7.
        </CardDescription>
        <Link
          href={`/mi-espacio/${community}/asistente`}
          className="mt-3 inline-block text-sm font-semibold text-primary hover:underline"
          data-testid="resident-assistant-link"
        >
          Abrir asistente →
        </Link>
      </Card>

      <Card className="mt-4">
        <CardTitle>Trámites de la comunidad</CardTitle>
        <CardDescription>
          Reporta PQRS con SLA, reserva áreas comunes y revisa comunicados y eventos.
        </CardDescription>
        <div className="mt-3 flex flex-wrap gap-4 text-sm">
          <Link
            href={`/mi-espacio/${community}/pqrs`}
            className="font-semibold text-primary hover:underline"
            data-testid="resident-pqrs-link"
          >
            PQRS →
          </Link>
          <Link
            href={`/mi-espacio/${community}/reservas`}
            className="font-semibold text-primary hover:underline"
            data-testid="resident-reservations-link"
          >
            Reservas →
          </Link>
          <Link
            href={`/mi-espacio/${community}/comunicados`}
            className="font-semibold text-primary hover:underline"
            data-testid="resident-announcements-link"
          >
            Comunicados y eventos →
          </Link>
        </div>
      </Card>

      <Card className="mt-4">
        <CardTitle>Mis datos personales (Ley 81)</CardTitle>
        <CardDescription>
          Descarga una copia de tus datos personales o solicita su supresión. La administración
          revisa la solicitud y queda registrada en la auditoría.
        </CardDescription>
        <PrivacyActions />
      </Card>
    </main>
  );
}
