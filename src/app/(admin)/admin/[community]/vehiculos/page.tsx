import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getCommunityMembership } from '@/lib/api/community-access';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { isAdminRole } from '@/modules/communities/members';
import { VehiclesManager, type VehicleRow } from './vehicles-manager';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VIEW_ROLES = ['org_admin', 'admin', 'staff', 'board_member'];

/** Vehículos y estacionamientos de la PH (FR-011). */
export default async function AdminVehiclesPage({
  params,
}: {
  params: Promise<{ community: string }>;
}) {
  const { community } = await params;
  if (!isSupabaseConfigured() || !UUID_RE.test(community)) {
    return (
      <div className="mx-auto max-w-4xl">
        <h1 className="font-serif text-3xl tracking-tight">Vehículos</h1>
        <p className="mt-2 text-sm text-muted">Modo demostración: Supabase no está configurado.</p>
      </div>
    );
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) notFound();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/admin/${community}/vehiculos`)}`);
  const membership = await getCommunityMembership(supabase, user.id, community);
  if (!membership) notFound();
  if (!VIEW_ROLES.includes(membership.role)) redirect(`/mi-espacio/${community}`);

  const [{ data: communityData }, { data: vehiclesData }, { data: unitsData }] = await Promise.all([
    supabase.from('communities').select('name').eq('id', community).maybeSingle(),
    supabase
      .from('vehicles')
      .select('id, plate, kind, color, brand, model, parking_spot, unit_id, units(code)')
      .eq('community_id', community)
      .order('created_at', { ascending: false })
      .limit(500),
    supabase
      .from('units')
      .select('id, code')
      .eq('community_id', community)
      .eq('status', 'active')
      .order('code'),
  ]);
  if (!communityData) notFound();

  const vehicles = (vehiclesData ?? []) as unknown as VehicleRow[];
  const units = (unitsData ?? []) as Array<{ id: string; code: string }>;

  return (
    <div className="mx-auto max-w-5xl">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
        {(communityData as { name?: string }).name ?? 'Comunidad'} · Vehículos
      </p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">Vehículos y estacionamientos</h1>
      <p className="mt-2 text-sm text-muted">
        Registra placas, tipo de vehículo y estacionamiento asignado por unidad. El residente ve los
        vehículos de su unidad; administración y junta ven todos (FR-011).
      </p>

      <div className="mt-5">
        <VehiclesManager
          communityId={community}
          initialVehicles={vehicles}
          units={units}
          canEdit={isAdminRole(membership.role)}
        />
      </div>

      <div className="mt-6 flex flex-wrap gap-4 text-sm">
        <Link href={`/admin/${community}/estructura`} className="font-semibold text-primary hover:underline">
          ← Estructura
        </Link>
      </div>
    </div>
  );
}
