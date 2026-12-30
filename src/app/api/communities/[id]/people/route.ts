import { getCommunityMembership } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, requireApiContext } from '@/lib/api/http';

type RouteParams = { params: Promise<{ id: string }> };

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

type PersonSummary = {
  id: string;
  full_name: string;
  email: string | null;
  phone_e164: string | null;
  memberships: Array<{ id: string; role: string; status: string }>;
  units: Array<{ unit_id: string; code: string | null; kind: string }>;
};

/** GET /api/communities/:id/people — personas, roles y unidades de la PH. */
export async function GET(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.people.list');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const membership = await getCommunityMembership(supabase, user.id, id);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');

  const [membershipsResult, relationsResult] = await Promise.all([
    supabase
      .from('memberships')
      .select('id, role, status, person_id, people(id, full_name, email, phone_e164)')
      .eq('community_id', id),
    supabase
      .from('unit_relations')
      .select('unit_id, person_id, kind, units(code)')
      .eq('community_id', id),
  ]);
  if (membershipsResult.error) return errorResponse(membershipsResult.error);
  if (relationsResult.error) return errorResponse(relationsResult.error);

  const peopleById = new Map<string, PersonSummary>();
  const ensurePerson = (
    personId: string,
    info: { full_name: string; email: string | null; phone_e164: string | null } | null,
  ): PersonSummary => {
    const existing = peopleById.get(personId);
    if (existing) return existing;
    const created: PersonSummary = {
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
    const person = ensurePerson(row.person_id, row.people);
    person.memberships.push({ id: row.id, role: row.role, status: row.status });
  }
  for (const row of (relationsResult.data ?? []) as unknown as RelationRow[]) {
    const person = ensurePerson(row.person_id, null);
    person.units.push({ unit_id: row.unit_id, code: row.units?.code ?? null, kind: row.kind });
  }

  const people = [...peopleById.values()].sort((a, b) =>
    a.full_name.localeCompare(b.full_name, 'es'),
  );
  return jsonOk({ people, role: membership.role }, requestId);
}
