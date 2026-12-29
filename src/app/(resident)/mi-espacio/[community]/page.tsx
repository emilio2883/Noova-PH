import { Card, CardDescription, CardTitle } from '@/components/ui/card';

export default async function ResidentHomePage({
  params,
}: {
  params: Promise<{ community: string }>;
}) {
  const { community } = await params;

  return (
    <main className="mx-auto max-w-md px-5 py-10">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
        Mi espacio · {community}
      </p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">Hola residente</h1>
      <p className="mt-2 text-sm text-muted">
        Aquí verás tu saldo, podrás pagar y reservar áreas comunes. Aún no hay cargos para tu
        unidad.
      </p>
      <Card className="mt-6">
        <CardTitle>Saldo pendiente</CardTitle>
        <CardDescription>Sin cargos registrados</CardDescription>
        <p className="mt-3 text-4xl font-bold tabular-nums tracking-tight">—</p>
      </Card>
      <Card className="mt-3">
        <CardTitle>Tu estado de cuenta</CardTitle>
        <CardDescription>
          Cuando la administración emita la cuota del mes, aparecerá aquí con su desglose y el
          enlace de pago.
        </CardDescription>
      </Card>
    </main>
  );
}
