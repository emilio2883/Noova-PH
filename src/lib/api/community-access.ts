import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Rol activo del usuario en una comunidad (o null si no es miembro).
 * Se apoya en RLS: si el usuario no pertenece a la PH, la consulta no ve nada.
 */
export async function getCommunityRole(
  supabase: SupabaseClient,
  userId: string,
  communityId: string,
): Promise<string | null> {
  const { data: person } = await supabase
    .from('people')
    .select('id')
    .eq('auth_user_id', userId)
    .maybeSingle();
  const personId = (person as { id?: string } | null)?.id;
  if (!personId) return null;

  const { data: membership } = await supabase
    .from('memberships')
    .select('role')
    .eq('community_id', communityId)
    .eq('person_id', personId)
    .eq('status', 'active')
    .limit(1)
    .maybeSingle();

  return (membership as { role?: string } | null)?.role ?? null;
}

/** Igual que getCommunityRole pero devuelve también el person_id (para created_by). */
export async function getCommunityMembership(
  supabase: SupabaseClient,
  userId: string,
  communityId: string,
): Promise<{ role: string; personId: string } | null> {
  const { data: person } = await supabase
    .from('people')
    .select('id')
    .eq('auth_user_id', userId)
    .maybeSingle();
  const personId = (person as { id?: string } | null)?.id;
  if (!personId) return null;

  const { data: membership } = await supabase
    .from('memberships')
    .select('role')
    .eq('community_id', communityId)
    .eq('person_id', personId)
    .eq('status', 'active')
    .limit(1)
    .maybeSingle();

  const role = (membership as { role?: string } | null)?.role;
  return role ? { role, personId } : null;
}
