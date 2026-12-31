import { Card, CardDescription, CardTitle } from '@/components/ui/card';

const kpis = [
  { label: 'Recaudación del mes', value: '—' },
  { label: 'Morosidad', value: '—' },
  { label: 'Unidades al día', value: '—' },
  { label: 'Caja disponible', value: '—' },
];

export default async function DashboardPage({
  params,
}: {
  params: Promise<{ community: string }>;
}) {
  const { community } = await params;

  return (
    <div className="mx-auto max-w-5xl">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
        Comunidad · {community}
      </p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">Dashboard</h1>
      <p className="mt-2 text-sm text-muted">
        Los indicadores se derivan del libro mayor. Aún no hay movimientos para esta comunidad.
      </p>

      <div className="mt-4 flex flex-wrap gap-4 text-sm">
        <a href={`/admin/${community}/estructura`} className="font-semibold text-primary hover:underline">
          Estructura (torres y unidades) →
        </a>
        <a href={`/admin/${community}/personas`} className="font-semibold text-primary hover:underline">
          Personas e invitaciones →
        </a>
        <a href={`/admin/${community}/finanzas`} className="font-semibold text-primary hover:underline">
          Finanzas y facturación →
        </a>
        <a href={`/admin/${community}/conciliacion`} className="font-semibold text-primary hover:underline">
          Conciliación bancaria →
        </a>
      </div>

      <dl className="mt-7 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map((kpi) => (
          <div key={kpi.label} className="rounded-lg border border-line bg-surface/60 px-4 py-4">
            <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted">
              {kpi.label}
            </dt>
            <dd className="mt-2 text-3xl font-bold tabular-nums tracking-tight">{kpi.value}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-4 grid gap-3 lg:grid-cols-2">
        <Card>
          <CardTitle>Primeros pasos</CardTitle>
          <CardDescription>
            Cuando la comunidad esté configurada verás aquí la facturación del período, las
            unidades críticas y las aprobaciones del copiloto.
          </CardDescription>
          <ol className="mt-4 space-y-2 text-sm text-muted">
            <li>1. Configura torres, unidades y coeficientes (US1).</li>
            <li>2. Emite la facturación mensual y el fondo para imprevistos (US2).</li>
            <li>3. Comparte el enlace de pago y concilia los pagos (US3).</li>
          </ol>
        </Card>
        <Card>
          <CardTitle>Fundaciones activas</CardTitle>
          <CardDescription>
            Base técnica ya disponible en este repositorio, lista para conectar a Supabase.
          </CardDescription>
          <ul className="mt-4 space-y-2 text-sm text-muted">
            <li>· Dinero exacto en centavos y reparto por coeficientes.</li>
            <li>· Libro mayor de doble entrada con asientos inmutables.</li>
            <li>· Idempotencia para pagos y webhooks.</li>
            <li>· Auditoría append-only y RLS por community_id.</li>
          </ul>
        </Card>
      </div>
    </div>
  );
}
