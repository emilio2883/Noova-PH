import Link from 'next/link';
import type { ReactNode } from 'react';

const nav = ['Dashboard', 'Unidades', 'Finanzas', 'Pagos y cobros', 'PQRS', 'Agentes'];

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh">
      <aside className="hidden w-60 flex-col border-r border-line bg-surface/40 px-4 py-5 md:flex">
        <Link href="/" className="px-2 font-serif text-xl font-semibold tracking-tight">
          Noova<span className="text-primary">.</span>
          <span className="ml-2 font-mono text-[9px] uppercase tracking-[0.14em] text-muted">PH</span>
        </Link>
        <nav className="mt-7 flex flex-col gap-1 text-sm" aria-label="Navegación principal">
          {nav.map((item, index) => (
            <span
              key={item}
              className={
                index === 0
                  ? 'rounded-md bg-primary/10 px-3 py-2 font-semibold text-foreground'
                  : 'rounded-md px-3 py-2 text-muted'
              }
            >
              {item}
            </span>
          ))}
        </nav>
        <p className="mt-auto px-2 text-[11px] leading-relaxed text-muted">
          Fundaciones · Fase 1
          <br />
          Los módulos se habilitan historia por historia.
        </p>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-between border-b border-line px-6">
          <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted">
            Panel administrativo
          </span>
          <Link href="/login" className="text-xs text-muted hover:text-foreground">
            Cuenta
          </Link>
        </header>
        <main className="flex-1 px-6 py-7">{children}</main>
      </div>
    </div>
  );
}
