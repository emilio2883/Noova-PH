import { notFound, redirect } from 'next/navigation';
import { getCommunityRole } from '@/lib/api/community-access';
import { listCommunityStructure } from '@/lib/api/community-data';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { coefficientSummary } from '@/modules/communities/communities';
import { isAdminRole } from '@/modules/communities/members';
import { StructureManager } from './structure-manager';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function StructurePage({
  params,
}: {
  params: Promise<{ community: string }>;
}) {
  const { community } = await params;

  if (!isSupabaseConfigured()) {
    return (
      <div className="mx-auto max-w-3xl">
        <h1 className="font-serif text-3xl tracking-tight">Estructura de la comunidad</h1>
        <p className="mt-2 text-sm text-muted">
          Modo demostración: Supabase no está configurado en este entorno. Levanta la base local con
          <span className="font-mono"> npm run db:start && npm run db:reset </span>
          y configura <span className="font-mono">.env.local</span> para administrar una PH real.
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
  if (!user) {
    console.warn('[estructura] sin usuario en página → /login');
    redirect(`/login?next=${encodeURIComponent(`/admin/${community}/estructura`)}`);
  }

  const role = await getCommunityRole(supabase, user.id, community);
  if (!role) notFound();

  const { data: communityRow } = await supabase
    .from('communities')
    .select('id, name')
    .eq('id', community)
    .maybeSingle();
  if (!communityRow) notFound();

  const { towers, units } = await listCommunityStructure(supabase, community);
  const summary = coefficientSummary(units.map((unit) => ({ coefficientBps: unit.coefficient_bps })));

  return (
    <StructureManager
      communityId={community}
      communityName={(communityRow as { name: string }).name}
      towers={towers.map((tower) => ({ id: tower.id, name: tower.name }))}
      units={units}
      summary={summary}
      role={role}
      canEdit={isAdminRole(role)}
    />
  );
}
