import { notFound, redirect } from 'next/navigation';
import { getCommunityRole } from '@/lib/api/community-access';
import { listCommunityPeople, listCommunityStructure } from '@/lib/api/community-data';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { isAdminRole } from '@/modules/communities/members';
import { PeopleManager } from './people-manager';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function PeoplePage({
  params,
}: {
  params: Promise<{ community: string }>;
}) {
  const { community } = await params;

  if (!isSupabaseConfigured()) {
    return (
      <div className="mx-auto max-w-3xl">
        <h1 className="font-serif text-3xl tracking-tight">Personas e invitaciones</h1>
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
  if (!user) redirect(`/login?next=${encodeURIComponent(`/admin/${community}/personas`)}`);

  const role = await getCommunityRole(supabase, user.id, community);
  if (!role) notFound();

  const [people, structure, communityRow] = await Promise.all([
    listCommunityPeople(supabase, community),
    listCommunityStructure(supabase, community),
    supabase.from('communities').select('id, name').eq('id', community).maybeSingle(),
  ]);
  if (!communityRow.data) notFound();

  return (
    <PeopleManager
      communityId={community}
      communityName={(communityRow.data as { name: string }).name}
      people={people}
      units={structure.units.map((unit) => ({
        id: unit.id,
        code: unit.code,
        tower_name: unit.tower_name,
      }))}
      role={role}
      canEdit={isAdminRole(role)}
    />
  );
}
