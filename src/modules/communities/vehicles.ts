import { DomainValidationError } from '@/lib/errors';

/** Vehículos y estacionamientos por unidad (FR-011). */

export const VEHICLE_KINDS = ['car', 'motorcycle', 'bicycle', 'other'] as const;
export type VehicleKind = (typeof VEHICLE_KINDS)[number];

export const VEHICLE_KIND_LABELS: Record<VehicleKind, string> = {
  car: 'Automóvil',
  motorcycle: 'Motocicleta',
  bicycle: 'Bicicleta',
  other: 'Otro',
};

export interface VehicleInput {
  plate: string;
  kind?: string | null;
  color?: string | null;
  brand?: string | null;
  model?: string | null;
  parkingSpot?: string | null;
  notes?: string | null;
}

export interface VehicleNormalized {
  plate: string;
  kind: VehicleKind;
  color: string | null;
  brand: string | null;
  model: string | null;
  parkingSpot: string | null;
  notes: string | null;
}

/** Normaliza placas: mayúsculas, sin espacios internos ni símbolos raros. */
export function normalizePlate(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 12);
}

function cleanOptional(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed.slice(0, maxLength);
}

export function validateVehicle(input: VehicleInput): VehicleNormalized {
  const plate = normalizePlate(String(input.plate ?? ''));
  if (plate.length < 2 || plate.length > 12) {
    throw new DomainValidationError('plate', 'La placa debe tener entre 2 y 12 caracteres alfanuméricos');
  }
  const rawKind = (input.kind ?? 'car') as VehicleKind;
  if (!VEHICLE_KINDS.includes(rawKind)) {
    throw new DomainValidationError('kind', 'Tipo de vehículo inválido (car, motorcycle, bicycle u other)');
  }
  return {
    plate,
    kind: rawKind,
    color: cleanOptional(input.color, 40),
    brand: cleanOptional(input.brand, 40),
    model: cleanOptional(input.model, 40),
    parkingSpot: cleanOptional(input.parkingSpot, 30),
    notes: cleanOptional(input.notes, 200),
  };
}
