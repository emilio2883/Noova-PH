import Link from 'next/link';
import type { ReactNode } from 'react';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-6 py-12">
      <Link href="/" className="mb-8 font-serif text-2xl font-semibold tracking-tight">
        Noova<span className="text-primary">.</span>
        <span className="ml-2 font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
          PH
        </span>
      </Link>
      <div className="w-full max-w-md rounded-lg border border-line bg-surface/60 p-7">
        {children}
      </div>
    </main>
  );
}
