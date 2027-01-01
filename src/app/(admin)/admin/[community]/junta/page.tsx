import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getCommunityRole } from '@/lib/api/community-access';
import { loadKpiInput, kpiRpcToSet, type KpiRpcRow } from '@/lib/api/kpi-data';
import { formatCents, type Currency } from '@/lib/money';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { dateInPanama } from '@/modules/billing/statement';
import { todayInPanama } from '@/modules/billing/late-fees';
import { isAdminRole } from '@/modules/communities/members';
import { computeKpis, type KpiSet } from '@/modules/ledger/reports';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BOARD_ROLES = ['org_admin', 'admin', 'staff', 'board_member'];

type AuditRow = {
  id: number;
  action: string;
  actor_type: string;
  actor_id: string;
  entity_type: string;
  entity_id: string | null;
  created_at: string;
};

/**
 * Vista de junta directiva (US4 / FR-036): panel en modo solo lectura + últimas
 * acciones administrativas. No expone formularios de escritura.
 */
export default async function BoardPage({
  params,
}: {
  params: Promise<{ community: string }>;
}) {
  const { community } = await params;

  if (!isSupabaseConfigured()) {
    return (
      <div className="mx-auto max-w-3xl">
        <h1 className="font-serif text-3xl tracking-tight">Vista de junta directiva</h1>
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
  if (!user) redirect(`/login?next=${encodeURIComponent(`/admin/${community}/junta`)}`);

  const role = await getCommunityRole(supabase, user.id, community);
  if (!role) notFound();
  if (!BOARD_ROLES.includes(role)) notFound();

  const { data: communityData } = await supabase
    .from('communities')
    .select('name, currency')
    .eq('id', community)
    .maybeSingle();
  if (!communityData) notFound();
  const communityRow = communityData as unknown as { name: string; currency: string };
  const currency: Currency = communityRow.currency === 'PAB' ? 'PAB' : 'USD';

  const today = todayInPanama();
  const asOf = today;
  const month = today.slice(0, 7);

  const rpcResult = await supabase.rpc('community_kpis', {
    p_community_id: community,
    p_month: month,
    p_as_of: asOf,
  });

  let kpis: KpiSet | null = null;
  if (!rpcResult.error && rpcResult.data) {
    kpis = kpiRpcToSet(rpcResult.data as unknown as KpiRpcRow, currency);
  } else {
    try {
      const input = await loadKpiInput(supabase, community, month, asOf, currency);
      kpis = computeKpis(input);
    } catch {
      kpis = null;
    }
  }

  const { data: auditData } = await supabase
    .from('audit_log')
    .select('id, action, actor_type, actor_id, entity_type, entity_id, created_at')
    .eq('community_id', community)
    .order('created_at', { ascending: false })
    .limit(10);
  const auditRows = (auditData ?? []) as unknown as AuditRow[];

  const cards = [
    { key: 'collection', label: 'Recaudación del mes', value: kpis ? formatCents(kpis.collectionCents, currency) : '—' },
    { key: 'delinquency', label: '% de morosidad', value: kpis ? `${(kpis.delinquencyRateBps / 100).toFixed(2)} %` : '—' },
    { key: 'units', label: 'Unidades al día', value: kpis ? `${kpis.unitsUpToDate} / ${kpis.unitsTotal}` : '—' },
    { key: 'expenses', label: 'Gastos del mes', value: kpis ? formatCents(kpis.expensesCents, currency) : '—' },
    { key: 'cash', label: 'Saldo de caja', value: kpis ? formatCents(kpis.cashCents, currency) : '—' },
    { key: 'reserve', label: 'Fondo para Imprevistos', value: kpis ? formatCents(kpis.reserveBalanceCents, currency) : '—' },
  ];

  return (
    <div className="mx-auto max-w-5xl">
      <div className="flex flex-wrap items-center gap-3">
        <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
          {communityRow.name} · Junta directiva
        </p>
        <span
          className="rounded-full border border-warn/50 bg-warn/10 px-2 py-0.5 text-[11px] font-semibold text-warn"
          data-testid="board-readonly-badge"
        >
          Solo lectura
        </span>
      </div>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">Vista de junta directiva</h1>
      <p className="mt-2 text-sm text-muted">
        Panel de salud financiera y registro de auditoría en modo lectura, con fecha de corte{' '}
        <span className="font-semibold text-foreground" data-testid="board-as-of">
          {kpis?.asOf ?? asOf}
        </span>
        . Todos los números se derivan del libro mayor.
      </p>

      <dl className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => (
          <div key={card.key} className="rounded-lg border border-line bg-surface/60 px-4 py-4">
            <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted">
              {card.label}
            </dt>
            <dd
              className="mt-2 text-3xl font-bold tabular-nums tracking-tight"
              data-testid={`board-kpi-${card.key}`}
            >
              {card.value}
            </dd>
            <dd className="mt-1 text-xs">
              <a
                href={`/api/communities/${community}/kpis/${card.key === 'reserve' ? 'cash' : card.key === 'delinquency' ? 'overdue' : card.key === 'units' ? 'up_to_date' : card.key}/export?month=${month}&as_of=${asOf}`}
                className="font-semibold text-primary hover:underline"
              >
                Exportar CSV
              </a>
            </dd>
          </div>
        ))}
      </dl>

      <div className="mt-6 flex flex-wrap gap-4 text-sm">
        <Link
          href={`/admin/${community}/auditoria`}
          className="font-semibold text-primary hover:underline"
          data-testid="board-audit-link"
        >
          Ver registro de auditoría completo →
        </Link>
        {isAdminRole(role) ? (
          <Link
            href={`/admin/${community}/dashboard`}
            className="font-semibold text-primary hover:underline"
            data-testid="board-admin-panel-link"
          >
            Abrir panel administrativo →
          </Link>
        ) : null}
      </div>

      <section className="mt-8">
        <h2 className="font-serif text-xl tracking-tight">Últimas acciones administrativas</h2>
        {auditRows.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Sin acciones registradas todavía.</p>
        ) : (
          <div className="mt-3 overflow-x-auto rounded-lg border border-line" tabIndex={0}>
            <table className="w-full text-left text-sm" data-testid="board-audit-table">
              <thead className="bg-surface/70 text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-3 py-2">Fecha</th>
                  <th className="px-3 py-2">Acción</th>
                  <th className="px-3 py-2">Actor</th>
                  <th className="px-3 py-2">Entidad</th>
                </tr>
              </thead>
              <tbody>
                {auditRows.map((row) => (
                  <tr key={row.id} className="border-t border-line/70">
                    <td className="px-3 py-2 font-mono text-xs">{dateInPanama(row.created_at)}</td>
                    <td className="px-3 py-2 font-mono text-xs">{row.action}</td>
                    <td className="px-3 py-2 text-xs">
                      {row.actor_type} · {row.actor_id.slice(0, 8)}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {row.entity_type} {row.entity_id ? row.entity_id.slice(0, 8) : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
