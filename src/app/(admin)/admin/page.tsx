import Link from 'next/link';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';

export default function AdminHomePage() {
  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="font-serif text-3xl tracking-tight">Tus comunidades</h1>
      <p className="mt-2 text-sm text-muted">
        Cuando tengas una membresía activa, tu comunidad aparecerá aquí. Mientras tanto puedes
        explorar el panel con datos de demostración.
      </p>
      <Card className="mt-6">
        <CardTitle>Comunidad de demostración</CardTitle>
        <CardDescription>
          Estructura vacía con los componentes base: panel, libro mayor y auditoría.
        </CardDescription>
        <Link
          href="/admin/demo/dashboard"
          className="mt-4 inline-block text-sm font-semibold text-primary hover:underline"
        >
          Abrir panel de demostración →
        </Link>
      </Card>
    </div>
  );
}
