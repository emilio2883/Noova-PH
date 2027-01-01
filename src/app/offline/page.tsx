import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Sin conexión · Noova PH' };

export default function OfflinePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center px-6 text-center">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">Sin conexión</p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">No hay conexión a internet</h1>
      <p className="mt-2 text-sm text-muted">
        Esta página quedó guardada en tu dispositivo. Cuando recuperes la señal vuelve a intentarlo
        para ver tus datos actualizados.
      </p>
      <Link
        href="/"
        className="mt-5 inline-block rounded-md bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground"
      >
        Reintentar
      </Link>
    </main>
  );
}
