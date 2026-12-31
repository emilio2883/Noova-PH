import { notFound, redirect } from 'next/navigation';
import { getCommunityRole } from '@/lib/api/community-access';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { isAdminRole } from '@/modules/communities/members';
import { ReconcileManager, type ExistingBankTransaction } from './reconcile-manager';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ReconciliationPage({
  params,
}: {
  params: Promise<{ community: string }>;
}) {
  const { community } = await params;

  if (!isSupabaseConfigured()) {
    return (
      <div className="mx-auto max-w-3xl">
        <h1 className="font-serif text-3xl tracking-tight">Conciliación bancaria</h1>
        <p className="mt-2 text-sm text-muted">
          Modo demostración: Supabase no está configurado en este entorno.
        </p>
      </div>
    );
  }
  if (!UUID_RE.test(community)) notFound();

  const supabase = await createSupabaseServerClient();
  if (!supabase) notFound();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/admin/${community}/conciliacion`)}`);

  const role = await getCommunityRole(supabase, user.id, community);
  if (!role) notFound();

  const { data: communityData } = await supabase
    .from('communities')
    .select('name, currency')
    .eq('id', community)
    .maybeSingle();
  if (!communityData) notFound();
  const communityRow = communityData as unknown as { name: string; currency: string };

  const { data: existingData } = await supabase
    .from('bank_transactions')
    .select('id, date, description, amount_cents, reference, match_status, confidence')
    .eq('community_id', community)
    .order('created_at', { ascending: false })
    .limit(60);

  const existing: ExistingBankTransaction[] = ((existingData ?? []) as Array<{
    id: string;
    date: string;
    description: string;
    amount_cents: number | string;
    reference: string | null;
    match_status: string;
    confidence: number | null;
  }>).map((row) => ({
    id: row.id,
    date: row.date,
    description: row.description,
    amountCents: Number(row.amount_cents),
    reference: row.reference,
    matchStatus: row.match_status,
    confidence: row.confidence === null ? null : Number(row.confidence),
  }));

  return (
    <ReconcileManager
      communityId={community}
      communityName={communityRow.name}
      currency={communityRow.currency === 'PAB' ? 'PAB' : 'USD'}
      canEdit={isAdminRole(role)}
      existingTransactions={existing}
    />
  );
}
