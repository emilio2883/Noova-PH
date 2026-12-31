/**
 * Dominio de comunicados y eventos (US9 / FR-041): porcentaje de lectura por
 * torre (en bps enteros) y resumen de confirmaciones de asistencia.
 */
export interface ReadUnit {
  id: string;
  towerName: string | null;
}

export interface ReaderRelation {
  unitId: string;
  personId: string;
}

export interface ReadStats {
  totalUnits: number;
  readUnits: number;
  readPctBps: number;
  byTower: Array<{ tower: string; units: number; readUnits: number; pctBps: number }>;
}

export function toBps(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part * 10_000) / total);
}

export function computeReadStats(
  units: readonly ReadUnit[],
  relations: readonly ReaderRelation[],
  readerPersonIds: readonly string[],
): ReadStats {
  const readers = new Set(readerPersonIds);
  const unitsByReader = new Set<string>();
  for (const relation of relations) {
    if (readers.has(relation.personId)) unitsByReader.add(relation.unitId);
  }
  const towers = new Map<string, { units: number; readUnits: number }>();
  let readUnits = 0;
  for (const unit of units) {
    const tower = unit.towerName ?? 'Sin torre';
    const current = towers.get(tower) ?? { units: 0, readUnits: 0 };
    current.units += 1;
    if (unitsByReader.has(unit.id)) {
      current.readUnits += 1;
      readUnits += 1;
    }
    towers.set(tower, current);
  }
  return {
    totalUnits: units.length,
    readUnits,
    readPctBps: toBps(readUnits, units.length),
    byTower: [...towers.entries()]
      .map(([tower, counts]) => ({
        tower,
        units: counts.units,
        readUnits: counts.readUnits,
        pctBps: toBps(counts.readUnits, counts.units),
      }))
      .sort((a, b) => a.tower.localeCompare(b.tower)),
  };
}

export interface RsvpSummary {
  going: number;
  notGoing: number;
  total: number;
}

export function rsvpSummary(rsvps: ReadonlyArray<{ response: string }>): RsvpSummary {
  let going = 0;
  let notGoing = 0;
  for (const rsvp of rsvps) {
    if (rsvp.response === 'going') going += 1;
    else if (rsvp.response === 'not_going') notGoing += 1;
  }
  return { going, notGoing, total: going + notGoing };
}

export function formatPctBps(bps: number): string {
  return `${(bps / 100).toFixed(1)} %`;
}
