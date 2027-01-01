'use client';

import Link from 'next/link';
import { useParams, usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

const ITEMS = [
  { segment: 'dashboard', label: 'Dashboard' },
  { segment: 'estructura', label: 'Estructura' },
  { segment: 'vehiculos', label: 'Vehículos' },
  { segment: 'personas', label: 'Personas e invitaciones' },
  { segment: 'finanzas', label: 'Finanzas y facturación' },
  { segment: 'conciliacion', label: 'Conciliación bancaria' },
  { segment: 'pqrs', label: 'PQRS' },
  { segment: 'reservas', label: 'Reservas' },
  { segment: 'comunicados', label: 'Comunicados' },
  { segment: 'fiscal', label: 'Facturación fiscal' },
  { segment: 'agentes', label: 'Copiloto IA' },
  { segment: 'junta', label: 'Junta directiva' },
  { segment: 'auditoria', label: 'Auditoría' },
] as const;

export function AdminNav() {
  const pathname = usePathname();
  const params = useParams<{ community?: string }>();
  const community = typeof params?.community === 'string' ? params.community : null;

  return (
    <nav className="mt-7 flex flex-col gap-1 text-sm" aria-label="Navegación principal">
      <Link
        href="/admin"
        className={cn(
          'rounded-md px-3 py-2 transition-colors',
          pathname === '/admin' ? 'bg-primary/10 font-semibold text-foreground' : 'text-muted hover:text-foreground',
        )}
      >
        Mis comunidades
      </Link>
      {community
        ? ITEMS.map((item) => {
            const href = `/admin/${community}/${item.segment}`;
            const active = pathname === href || pathname.startsWith(`${href}/`);
            return (
              <Link
                key={item.segment}
                href={href}
                className={cn(
                  'rounded-md px-3 py-2 transition-colors',
                  active ? 'bg-primary/10 font-semibold text-foreground' : 'text-muted hover:text-foreground',
                )}
              >
                {item.label}
              </Link>
            );
          })
        : null}
      <Link
        href="/admin/onboarding"
        className={cn(
          'mt-2 rounded-md px-3 py-2 text-primary transition-colors hover:bg-primary/10',
          pathname === '/admin/onboarding' ? 'bg-primary/10 font-semibold' : '',
        )}
      >
        + Nueva comunidad
      </Link>
    </nav>
  );
}
