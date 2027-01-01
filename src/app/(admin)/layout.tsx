import Link from 'next/link';
import type { ReactNode } from 'react';
import { AdminNav } from '@/components/admin-nav';

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh">
      <a
        href="#contenido"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-foreground"
      >
        Saltar al contenido
      </a>
      <aside className="hidden w-60 flex-col border-r border-line bg-surface/40 px-4 py-5 md:flex">
        <Link href="/" className="px-2 font-serif text-xl font-semibold tracking-tight">
          Noova<span className="text-primary">.</span>
          <span className="ml-2 font-mono text-[9px] uppercase tracking-[0.14em] text-muted">PH</span>
        </Link>
        <AdminNav />
        <p className="mt-auto px-2 text-[11px] leading-relaxed text-muted">
          Fase 1 · US1
          <br />
          Estructura, personas e invitaciones.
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
        <main id="contenido" className="flex-1 px-6 py-7">
          {children}
        </main>
      </div>
    </div>
  );
}
