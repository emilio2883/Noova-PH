import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getCommunityRole } from '@/lib/api/community-access';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { dateInPanama } from '@/modules/billing/statement';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AUDIT_ROLES = ['org_admin', 'admin', 'staff', 'board_member'];

type AuditRow = {
  id: number;
  action: string;
  actor_type: string;
  actor_id: string;
  entity_type: string;
  entity_id: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
};

const ACTION_LABELS: Record<string, string> = {
  'payment.succeeded': 'Pago aplicado',
  'payment.refunded': 'Pago reembolsado',
  'payment.intent_created': 'Intento de pago creado',
  'billing.period_issued': 'Período facturado',
  'charge.late_fee_applied': 'Recargo por mora aplicado',
  'auth.login': 'Inicio de sesión',
  'membership.role_changed': 'Rol de miembro cambiado',
  'community.settings_updated': 'Configuración de la PH actualizada',
};

/** Registro de auditoría de la PH (US4 / FR-036): solo lectura, staff y junta. */
export default async function AuditPage({
  params,
  searchParams,
}: {
  params: Promise<{ community: string }>;
  searchParams: Promise<{ action?: string }>;
}) {
  const { community } = await params;
  const query = await searchParams;

  if (!isSupabaseConfigured()) {
    return (
      <div className="mx-auto max-w-4xl">
        <h1 className="font-serif text-3xl tracking-tight">Registro de auditoría</h1>
        <p className="mt-2 text-sm text-muted">Modo demostración: Supabase no está configurado.</p>
      </div>
    );
  }
  if (!UUID_RE.test(community)) notFound();

  const supabase = await createSupabaseServerClient();
  if (!supabase) notFound();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/admin/${community}/auditoria`)}`);

  const role = await getCommunityRole(supabase, user.id, community);
  if (!role) notFound();
  if (!AUDIT_ROLES.includes(role)) notFound();

  const { data: communityData } = await supabase
    .from('communities')
    .select('name')
    .eq('id', community)
    .maybeSingle();
  if (!communityData) notFound();

  const actionFilter = (query.action ?? '').trim().slice(0, 80);
  let rowsQuery = supabase
    .from('audit_log')
    .select('id, action, actor_type, actor_id, entity_type, entity_id, metadata, created_at')
    .eq('community_id', community)
    .order('created_at', { ascending: false })
    .limit(100);
  if (actionFilter !== '') {
    rowsQuery = rowsQuery.ilike('action', `%${actionFilter}%`);
  }
  const { data: auditData } = await rowsQuery;
  const rows = (auditData ?? []) as unknown as AuditRow[];

  return (
    <div className="mx-auto max-w-5xl">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
        {(communityData as { name: string }).name} · Auditoría
      </p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">Registro de auditoría</h1>
      <p className="mt-2 text-sm text-muted">
        Bitácora append-only de acciones sensibles (pagos, reembolsos, facturación, agentes). Solo
        lectura para administración, staff y junta directiva.
      </p>

      <form method="get" className="mt-4 flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="action" className="block text-xs uppercase tracking-wide text-muted">
            Filtrar por acción
          </label>
          <input
            id="action"
            name="action"
            type="text"
            defaultValue={actionFilter}
            placeholder="payment.succeeded"
            data-testid="audit-action-filter"
            className="mt-1 w-64 rounded-md border border-line bg-surface px-2.5 py-1.5 text-sm text-foreground"
          />
        </div>
        <button
          type="submit"
          data-testid="audit-filter-submit"
          className="rounded-md border border-line px-3 py-1.5 text-sm font-semibold text-foreground hover:bg-primary/10"
        >
          Filtrar
        </button>
        <Link
          href={`/admin/${community}/junta`}
          className="ml-auto text-sm font-semibold text-primary hover:underline"
        >
          ← Vista de junta
        </Link>
      </form>

      <div className="mt-5 overflow-x-auto rounded-lg border border-line" tabIndex={0}>
        <table className="w-full text-left text-sm" data-testid="audit-table">
          <thead className="bg-surface/70 text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-3 py-2">Fecha</th>
              <th className="px-3 py-2">Acción</th>
              <th className="px-3 py-2">Actor</th>
              <th className="px-3 py-2">Entidad</th>
              <th className="px-3 py-2">Detalle</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3 py-4 text-sm text-muted">
                  Sin registros para el filtro seleccionado.
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.id} className="border-t border-line/70" data-testid="audit-row">
                  <td className="px-3 py-2 font-mono text-xs">{dateInPanama(row.created_at)}</td>
                  <td className="px-3 py-2">
                    <span className="font-mono text-xs">{row.action}</span>
                    {ACTION_LABELS[row.action] ? (
                      <span className="ml-2 text-xs text-muted">{ACTION_LABELS[row.action]}</span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {row.actor_type} · {row.actor_id.slice(0, 8)}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {row.entity_type} {row.entity_id ? row.entity_id.slice(0, 8) : ''}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px] text-muted">
                    {row.metadata && Object.keys(row.metadata).length > 0
                      ? JSON.stringify(row.metadata).slice(0, 120)
                      : '—'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-muted">{rows.length} registros (máx. 100 más recientes)</p>
    </div>
  );
}
