import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getCommunityMembership } from '@/lib/api/community-access';
import type { Currency } from '@/lib/money';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { FiscalManager, type ChargeLite, type FiscalSettingsLite, type InvoiceLite } from './fiscal-manager';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VIEW_ROLES = ['org_admin', 'admin', 'staff', 'board_member'];
const ADMIN_ROLES = ['org_admin', 'admin'];

/** Facturación electrónica (US10 / FR-053–FR-054): configuración, emisión y documentos. */
export default async function AdminFiscalPage({
  params,
}: {
  params: Promise<{ community: string }>;
}) {
  const { community } = await params;
  if (!isSupabaseConfigured() || !UUID_RE.test(community)) {
    return (
      <div className="mx-auto max-w-4xl">
        <h1 className="font-serif text-3xl tracking-tight">Facturación fiscal</h1>
        <p className="mt-2 text-sm text-muted">Modo demostración: Supabase no está configurado.</p>
      </div>
    );
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) notFound();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/admin/${community}/fiscal`)}`);
  const membership = await getCommunityMembership(supabase, user.id, community);
  if (!membership) notFound();
  if (!VIEW_ROLES.includes(membership.role)) redirect(`/mi-espacio/${community}`);

  const [communityResult, settingsResult, chargesResult, invoicesResult] = await Promise.all([
    supabase.from('communities').select('name, currency').eq('id', community).maybeSingle(),
    supabase
      .from('fiscal_settings')
      .select('ruc, legal_name, itbms_bps, enabled')
      .eq('community_id', community)
      .maybeSingle(),
    supabase
      .from('charges')
      .select('id, folio, description, amount_cents, status, units(code)')
      .eq('community_id', community)
      .order('created_at', { ascending: false })
      .limit(25),
    supabase
      .from('fiscal_invoices')
      .select('id, invoice_number, doc_type, status, cufe, total_cents, issued_at, paid_at, charge_id, parent_invoice_id, error_message, receptor_name')
      .eq('community_id', community)
      .order('created_at', { ascending: false })
      .limit(40),
  ]);
  if (!communityResult.data) notFound();
  const communityRow = communityResult.data as unknown as { name: string; currency: string };
  const currency: Currency = communityRow.currency === 'PAB' ? 'PAB' : 'USD';
  const settingsRow = settingsResult.data as
    | { ruc?: string; legal_name?: string; itbms_bps?: number | string; enabled?: boolean }
    | null;
  const settings: FiscalSettingsLite = {
    ruc: settingsRow?.ruc ?? '',
    legal_name: settingsRow?.legal_name ?? '',
    itbms_bps: Number(settingsRow?.itbms_bps ?? 0),
    enabled: Boolean(settingsRow?.enabled),
  };
  const charges = ((chargesResult.data ?? []) as unknown as Array<{
    id: string;
    folio: string;
    description: string;
    amount_cents: number | string;
    status: string;
    units: { code?: string } | null;
  }>).map((charge) => ({
    ...charge,
    amount_cents: Number(charge.amount_cents),
  })) as ChargeLite[];
  const invoices = ((invoicesResult.data ?? []) as unknown as Array<Record<string, unknown>>).map((row) => ({
    ...row,
    total_cents: Number(row.total_cents),
  })) as unknown as InvoiceLite[];
  const canEdit = ADMIN_ROLES.includes(membership.role);

  return (
    <div className="mx-auto max-w-5xl">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
        {communityRow.name} · Facturación electrónica
      </p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">Facturación fiscal</h1>
      <p className="mt-2 text-sm text-muted">
        Emite la factura electrónica de los cargos a través del PAC (SFEP/DGI), guarda XML/PDF y
        emite notas de crédito. Con el PAC simulado (dev/CI) el CUFE es determinista.
      </p>
      {canEdit ? (
        <FiscalManager
          communityId={community}
          settings={settings}
          charges={charges}
          invoices={invoices}
          currency={currency}
        />
      ) : (
        <p className="mt-4 text-sm text-muted" data-testid="fiscal-readonly">
          Solo administración puede configurar y emitir documentos fiscales (modo lectura para tu rol).
        </p>
      )}
      <div className="mt-6 flex flex-wrap gap-4 text-sm">
        <Link href={`/admin/${community}/dashboard`} className="font-semibold text-primary hover:underline">
          ← Dashboard
        </Link>
      </div>
    </div>
  );
}
