import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ChatPanel } from '@/components/chat-panel';
import { getCommunityMembership } from '@/lib/api/community-access';
import { panamaMonthStartIso } from '@/lib/agents/usage';
import { formatCents, type Currency } from '@/lib/money';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { dateInPanama } from '@/modules/billing/statement';
import {
  DEFAULT_MONTHLY_CREDIT_CENTS,
  evaluateCreditState,
} from '@/modules/saas/ai-credits';
import { AiScheduleForm } from './ai-schedule-form';
import { ApprovalsPanel, type AgentActionRaw } from './approvals-panel';
import { KnowledgeUpload } from './knowledge-upload';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_ROLES = ['org_admin', 'admin', 'staff', 'board_member'];

type HandoffRow = { id: string; reason: string; summary: string; created_at: string };
type DocumentRow = { id: string; title: string; version: string; page_count: number; created_at: string };

/**
 * Copiloto de administración (US6 / T054): chat con herramientas, cola de
 * aprobaciones humanas, handoffs, documentos para RAG y consumo de IA (T055).
 */
export default async function AgentHubPage({
  params,
}: {
  params: Promise<{ community: string }>;
}) {
  const { community } = await params;

  if (!isSupabaseConfigured() || !UUID_RE.test(community)) {
    return (
      <div className="mx-auto max-w-3xl">
        <h1 className="font-serif text-3xl tracking-tight">Copiloto IA</h1>
        <p className="mt-2 text-sm text-muted">
          Modo demostración: Supabase no está configurado en este entorno.
        </p>
      </div>
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) notFound();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/admin/${community}/agentes`)}`);

  const membership = await getCommunityMembership(supabase, user.id, community);
  if (!membership) notFound();
  if (!ALLOWED_ROLES.includes(membership.role)) redirect(`/mi-espacio/${community}/asistente`);

  const { data: communityData } = await supabase
    .from('communities')
    .select('name, currency')
    .eq('id', community)
    .maybeSingle();
  if (!communityData) notFound();
  const communityRow = communityData as unknown as { name: string; currency: string };
  const currency: Currency = communityRow.currency === 'PAB' ? 'PAB' : 'USD';

  const monthStart = panamaMonthStartIso();
  const [actionsResult, handoffsResult, docsResult, usageResult, settingsResult] = await Promise.all([
    supabase
      .from('agent_actions')
      .select('id, tool_name, risk, summary, status, args, error, expires_at, created_at, result')
      .eq('community_id', community)
      .order('created_at', { ascending: false })
      .limit(30),
    supabase
      .from('handoffs')
      .select('id, reason, summary, created_at')
      .eq('community_id', community)
      .eq('status', 'open')
      .order('created_at', { ascending: false })
      .limit(10),
    supabase
      .from('knowledge_documents')
      .select('id, title, version, page_count, created_at')
      .eq('community_id', community)
      .order('created_at', { ascending: false }),
    supabase
      .from('ai_usage')
      .select('credits_cents, cost_micros')
      .eq('community_id', community)
      .gte('created_at', monthStart),
    supabase
      .from('community_ai_settings')
      .select('paused, monthly_credit_cents, agent_hours_enabled, agent_hours_start, agent_hours_end')
      .eq('community_id', community)
      .maybeSingle(),
  ]);

  const actions = (actionsResult.data ?? []) as unknown as AgentActionRaw[];
  const handoffs = (handoffsResult.data ?? []) as unknown as HandoffRow[];
  const documents = (docsResult.data ?? []) as unknown as DocumentRow[];
  const usageRows = (usageResult.data ?? []) as Array<{ credits_cents: number | string; cost_micros: number | string }>;
  const usedCreditsCents = usageRows.reduce((sum, row) => sum + Number(row.credits_cents ?? 0), 0);
  const usedCostMicros = usageRows.reduce((sum, row) => sum + Number(row.cost_micros ?? 0), 0);
  const settingsRow = settingsResult.data as {
    paused?: boolean;
    monthly_credit_cents?: number | string;
    agent_hours_enabled?: boolean;
    agent_hours_start?: number | string;
    agent_hours_end?: number | string;
  } | null;
  const monthlyCreditCents =
    settingsRow?.monthly_credit_cents !== undefined && settingsRow?.monthly_credit_cents !== null
      ? Number(settingsRow.monthly_credit_cents)
      : DEFAULT_MONTHLY_CREDIT_CENTS;
  const paused = Boolean(settingsRow?.paused);
  const creditState = evaluateCreditState(monthlyCreditCents, usedCreditsCents);
  const pendingCount = actions.filter((action) => action.status === 'pending_approval').length;

  const stateLabel =
    paused || creditState.state === 'exhausted'
      ? 'Asistente pausado (límite o pausa manual)'
      : creditState.state === 'warn'
        ? 'Aviso: 80 % del crédito mensual consumido'
        : 'Operativo';

  return (
    <div className="mx-auto max-w-5xl">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
        {communityRow.name} · Agentes
      </p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">Copiloto de administración</h1>
      <p className="mt-2 text-sm text-muted">
        El copiloto consulta y propone; las acciones de dinero o comunicados masivos requieren tu
        aprobación explícita (un solo uso, vence en 15 minutos) y todo queda en la auditoría.
      </p>

      <div className="mt-6 grid gap-4 lg:grid-cols-5">
        <section className="lg:col-span-3">
          <h2 className="font-serif text-xl tracking-tight">Pregúntale a Noova</h2>
          <div className="mt-3">
            <ChatPanel communityId={community} variant="admin" />
          </div>
        </section>
        <aside className="lg:col-span-2">
          <section className="rounded-lg border border-line px-4 py-4" data-testid="ai-usage">
            <h2 className="font-serif text-lg tracking-tight">Uso de IA este mes</h2>
            <p className="mt-2 text-2xl font-bold tabular-nums tracking-tight">
              {formatCents(usedCreditsCents, currency)}
              <span className="ml-1 text-sm font-normal text-muted">
                de {formatCents(monthlyCreditCents, currency)} en créditos
              </span>
            </p>
            <p className="mt-1 text-xs text-muted">
              Costo estimado: {formatCents(Math.round(usedCostMicros / 10_000), 'USD')} ·{' '}
              {(creditState.usedBps / 100).toFixed(1)} % consumido
            </p>
            <p
              className={
                creditState.state === 'ok' && !paused
                  ? 'mt-2 text-xs font-semibold text-mint'
                  : 'mt-2 text-xs font-semibold text-warn'
              }
              data-testid="ai-usage-state"
            >
              {stateLabel}
            </p>
            <p className="mt-1 text-[11px] text-muted">
              El consumo se mide por conversación (tokens y costo por modelo); al agotar el crédito
              el asistente se degrada con un mensaje claro.
            </p>
          </section>
          <div className="mt-4">
            <AiScheduleForm
              communityId={community}
              enabled={Boolean(settingsRow?.agent_hours_enabled)}
              startHour={Number(settingsRow?.agent_hours_start ?? 0)}
              endHour={Number(settingsRow?.agent_hours_end ?? 24)}
            />
          </div>
        </aside>
      </div>

      <section className="mt-8">
        <h2 className="font-serif text-xl tracking-tight">
          Aprobaciones pendientes{' '}
          <span className="font-mono text-sm text-muted" data-testid="pending-approvals-count">
            ({pendingCount})
          </span>
        </h2>
        <ApprovalsPanel actions={actions} />
      </section>

      <div className="mt-8 grid gap-4 lg:grid-cols-2">
        <section className="rounded-lg border border-line px-4 py-4">
          <h2 className="font-serif text-xl tracking-tight">Handoffs abiertos</h2>
          {handoffs.length === 0 ? (
            <p className="mt-2 text-sm text-muted" data-testid="handoffs-empty">
              Sin conversaciones derivadas a una persona.
            </p>
          ) : (
            <ul className="mt-3 space-y-2" data-testid="handoffs-list">
              {handoffs.map((handoff) => (
                <li key={handoff.id} className="rounded-md border border-line px-3 py-2">
                  <p className="text-sm font-semibold text-foreground">{handoff.reason}</p>
                  <p className="mt-0.5 text-xs text-muted">{handoff.summary}</p>
                  <p className="mt-1 font-mono text-[10px] text-muted">
                    {dateInPanama(handoff.created_at)} · handoff {handoff.id.slice(0, 8)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-lg border border-line px-4 py-4">
          <h2 className="font-serif text-xl tracking-tight">Documentos de la PH (RAG)</h2>
          <p className="mt-1 text-xs text-muted">
            El asistente responde el reglamento citando documento, versión y página.
          </p>
          <KnowledgeUpload communityId={community} />
          {documents.length === 0 ? (
            <p className="mt-3 text-sm text-muted" data-testid="knowledge-docs-empty">
              Aún no hay documentos cargados.
            </p>
          ) : (
            <table className="mt-3 w-full text-left text-sm" data-testid="knowledge-docs">
              <thead className="text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="py-1">Título</th>
                  <th className="py-1">Versión</th>
                  <th className="py-1 text-right">Páginas</th>
                </tr>
              </thead>
              <tbody>
                {documents.map((document) => (
                  <tr key={document.id} className="border-t border-line/70">
                    <td className="py-1.5">{document.title}</td>
                    <td className="py-1.5 font-mono text-xs">{document.version}</td>
                    <td className="py-1.5 text-right tabular-nums">{document.page_count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      <div className="mt-6 flex flex-wrap gap-4 text-sm">
        <Link href={`/admin/${community}/auditoria`} className="font-semibold text-primary hover:underline">
          Ver auditoría de agentes →
        </Link>
        <Link href={`/admin/${community}/dashboard`} className="font-semibold text-primary hover:underline">
          Dashboard →
        </Link>
      </div>
    </div>
  );
}
