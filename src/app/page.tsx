import Link from 'next/link';
import { Button } from '@/components/ui/button';

const pillars = [
  {
    title: 'Administrar',
    body: 'Torres, unidades, coeficientes, propietarios e inquilinos con aislamiento por comunidad.',
  },
  {
    title: 'Cobrar',
    body: 'Cuotas, fondo para imprevistos y mora con tope legal; pagos con PSP local y conciliación.',
  },
  {
    title: 'Transparentar',
    body: 'Libro mayor de doble entrada, auditoría append-only y un panel trazable para la junta.',
  },
];

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-5xl flex-col justify-center px-6 py-16">
      <p className="font-mono text-xs uppercase tracking-[0.16em] text-primary">
        Noova Group · Fundaciones Fase 1
      </p>
      <h1 className="mt-4 max-w-3xl font-serif text-5xl leading-[1.05] tracking-tight sm:text-6xl">
        El sistema operativo para comunidades residenciales
      </h1>
      <p className="mt-5 max-w-2xl text-base leading-relaxed text-muted">
        Noova PH reúne administración, hub de pagos y agentes de IA con aprobación humana en una
        sola plataforma. Dinero exacto en centavos, aislamiento multi-tenant en la base de datos y
        trazabilidad de cada movimiento.
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Link href="/login">
          <Button>Entrar</Button>
        </Link>
        <Link href="/admin/demo/dashboard">
          <Button variant="outline">Ver panel admin</Button>
        </Link>
        <Link href="/mi-espacio/demo">
          <Button variant="ghost">Ver PWA del residente</Button>
        </Link>
      </div>
      <dl className="mt-14 grid gap-6 border-t border-line pt-8 sm:grid-cols-3">
        {pillars.map((pillar) => (
          <div key={pillar.title}>
            <dt className="font-serif text-xl">{pillar.title}</dt>
            <dd className="mt-2 text-sm leading-relaxed text-muted">{pillar.body}</dd>
          </div>
        ))}
      </dl>
    </main>
  );
}
