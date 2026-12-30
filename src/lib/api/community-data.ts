import type { SupabaseClient } from '@supabase/supabase-js';

export type StructureTower = { id: string; name: string; sort_order: number };

export type StructureUnit = {
  id: string;
  code: string;
  tower_id: string | null;
  tower_name: string | null;
  floor: number | null;
  area_m2: number | null;
  coefficient_bps: number;
  status: string;
};

type RawUnit = {
  id: string;
  code: string;
  tower_id: string | null;
  floor: number | null;
  area_m2: number | string | null;
  coefficient_bps: number;
  status: string;
  towers: { name: string } | null;
};

export type CommunityPerson = {
  id: string;
  full_name: string;
  email: string | null;
  phone_e164: string | null;
  memberships: Array<{ id: string; role: string; status: string }>;
  units: Array<{ unit_id: string; code: string | null; kind: string }>;
};

type MembershipRow = {
  id: string;
  role: string;
  status: string;
  person_id: string;
  people: { id: string; full_name: string; email: string | null; phone_e164: string | null } | null;
};

type RelationRow = {
  unit_id: string;
  person_id: string;
  kind: string;
  units: { code: string } | null;
};

export async function listCommunityStructure(
  supabase: SupabaseClient,
  communityId: string,
): Promise<{ towers: StructureTower[]; units: StructureUnit[] }> {
  const [unitsResult, towersResult] = await Promise.all([
    supabase
      .from('units')
      .select('id, code, tower_id, floor, area_m2, coefficient_bps, status, towers(name)')
      .eq('community_id', communityId)
      .order('code'),
    supabase
      .from('towers')
      .select('id, name, sort_order')
      .eq('community_id', communityId)
      .order('sort_order'),
  ]);
  if (unitsResult.error) throw unitsResult.error;
  if (towersResult.error) throw towersResult.error;

  const units = ((unitsResult.data ?? []) as unknown as RawUnit[]).map((unit) => ({
    id: unit.id,
    code: unit.code,
    tower_id: unit.tower_id,
    tower_name: unit.towers?.name ?? null,
    floor: unit.floor,
    area_m2: unit.area_m2 === null ? null : Number(unit.area_m2),
    coefficient_bps: unit.coefficient_bps,
    status: unit.status,
  }));

  return {
    towers: ((towersResult.data ?? []) as StructureTower[]).map((tower) => ({
      id: tower.id,
      name: tower.name,
      sort_order: tower.sort_order,
    })),
    units,
  };
}

export async function listCommunityPeople(
  supabase: SupabaseClient,
  communityId: string,
): Promise<CommunityPerson[]> {
  const [membershipsResult, relationsResult] = await Promise.all([
    supabase
      .from('memberships')
      .select('id, role, status, person_id, people(id, full_name, email, phone_e164)')
      .eq('community_id', communityId),
    supabase
      .from('unit_relations')
      .select('unit_id, person_id, kind, units(code)')
      .eq('community_id', communityId),
  ]);
  if (membershipsResult.error) throw membershipsResult.error;
  if (relationsResult.error) throw relationsResult.error;

  const peopleById = new Map<string, CommunityPerson>();
  const ensurePerson = (
    personId: string,
    info: { full_name: string; email: string | null; phone_e164: string | null } | null,
  ): CommunityPerson => {
    const existing = peopleById.get(personId);
    if (existing) return existing;
    const created: CommunityPerson = {
      id: personId,
      full_name: info?.full_name ?? 'Sin nombre',
      email: info?.email ?? null,
      phone_e164: info?.phone_e164 ?? null,
      memberships: [],
      units: [],
    };
    peopleById.set(personId, created);
    return created;
  };

  for (const row of (membershipsResult.data ?? []) as unknown as MembershipRow[]) {
    ensurePerson(row.person_id, row.people).memberships.push({
      id: row.id,
      role: row.role,
      status: row.status,
    });
  }
  for (const row of (relationsResult.data ?? []) as unknown as RelationRow[]) {
    ensurePerson(row.person_id, null).units.push({
      unit_id: row.unit_id,
      code: row.units?.code ?? null,
      kind: row.kind,
    });
  }

  return [...peopleById.values()].sort((a, b) => a.full_name.localeCompare(b.full_name, 'es'));
}
