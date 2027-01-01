'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

export interface VehicleRow {
  id: string;
  plate: string;
  kind: string;
  color: string | null;
  brand: string | null;
  model: string | null;
  parking_spot: string | null;
  unit_id: string | null;
  units: { code?: string } | null;
}

const KIND_LABELS: Record<string, string> = {
  car: 'Automóvil',
  motorcycle: 'Motocicleta',
  bicycle: 'Bicicleta',
  other: 'Otro',
};

/** FR-011: registro de vehículos y estacionamientos por unidad. */
export function VehiclesManager({
  communityId,
  initialVehicles,
  units,
  canEdit,
}: {
  communityId: string;
  initialVehicles: VehicleRow[];
  units: Array<{ id: string; code: string }>;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [plate, setPlate] = useState('');
  const [kind, setKind] = useState('car');
  const [unitId, setUnitId] = useState('');
  const [parkingSpot, setParkingSpot] = useState('');
  const [color, setColor] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function addVehicle(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const response = await fetch(`/api/communities/${communityId}/vehicles`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          plate,
          kind,
          unit_id: unitId || null,
          parking_spot: parkingSpot,
          color,
        }),
      });
      const data = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!response.ok) {
        setError(data?.error?.message ?? 'No se pudo registrar el vehículo');
        return;
      }
      setMessage(`Vehículo ${plate.toUpperCase()} registrado.`);
      setPlate('');
      setParkingSpot('');
      setColor('');
      router.refresh();
    } catch {
      setError('Error de red al registrar el vehículo');
    } finally {
      setBusy(false);
    }
  }

  async function removeVehicle(id: string) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/vehicles/${id}`, { method: 'DELETE' });
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
        setError(data?.error?.message ?? 'No se pudo eliminar el vehículo');
        return;
      }
      router.refresh();
    } catch {
      setError('Error de red al eliminar');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      {canEdit ? (
        <form onSubmit={addVehicle} className="rounded-lg border border-line px-3 py-3" data-testid="vehicle-form">
          <p className="text-sm font-semibold text-foreground">Registrar vehículo</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            <label className="text-xs text-muted">
              Placa
              <input
                value={plate}
                onChange={(event) => setPlate(event.target.value)}
                data-testid="vehicle-plate"
                placeholder="ABC-123"
                className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-foreground"
              />
            </label>
            <label className="text-xs text-muted">
              Tipo
              <select
                value={kind}
                onChange={(event) => setKind(event.target.value)}
                data-testid="vehicle-kind"
                className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-foreground"
              >
                {Object.entries(KIND_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-muted">
              Unidad
              <select
                value={unitId}
                onChange={(event) => setUnitId(event.target.value)}
                data-testid="vehicle-unit"
                className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-foreground"
              >
                <option value="">Sin unidad</option>
                {units.map((unit) => (
                  <option key={unit.id} value={unit.id}>
                    {unit.code}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-muted">
              Estacionamiento
              <input
                value={parkingSpot}
                onChange={(event) => setParkingSpot(event.target.value)}
                data-testid="vehicle-spot"
                placeholder="E-12"
                className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-foreground"
              />
            </label>
            <label className="text-xs text-muted">
              Color
              <input
                value={color}
                onChange={(event) => setColor(event.target.value)}
                data-testid="vehicle-color"
                placeholder="Gris"
                className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-foreground"
              />
            </label>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={busy}
              data-testid="vehicle-submit"
              className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
            >
              {busy ? 'Guardando…' : 'Registrar vehículo'}
            </button>
            {message ? (
              <span className="text-xs text-mint" data-testid="vehicle-message">
                {message}
              </span>
            ) : null}
            {error ? (
              <span className="text-xs text-coral" data-testid="vehicle-error">
                {error}
              </span>
            ) : null}
          </div>
        </form>
      ) : null}

      {initialVehicles.length === 0 ? (
        <p className="mt-4 text-sm text-muted" data-testid="vehicles-empty">
          Aún no hay vehículos registrados.
        </p>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-lg border border-line" tabIndex={0}>
          <table className="w-full text-left text-sm" data-testid="vehicles-table">
            <thead className="bg-surface/70 text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-3 py-2">Placa</th>
                <th className="px-3 py-2">Tipo</th>
                <th className="px-3 py-2">Unidad</th>
                <th className="px-3 py-2">Estacionamiento</th>
                <th className="px-3 py-2">Color</th>
                {canEdit ? <th className="px-3 py-2">Acciones</th> : null}
              </tr>
            </thead>
            <tbody>
              {initialVehicles.map((vehicle) => (
                <tr key={vehicle.id} className="border-t border-line/70" data-testid="vehicle-row">
                  <td className="px-3 py-2 font-mono text-xs">{vehicle.plate}</td>
                  <td className="px-3 py-2 text-xs">{KIND_LABELS[vehicle.kind] ?? vehicle.kind}</td>
                  <td className="px-3 py-2 text-xs">{vehicle.units?.code ?? '—'}</td>
                  <td className="px-3 py-2 text-xs">{vehicle.parking_spot ?? '—'}</td>
                  <td className="px-3 py-2 text-xs">{vehicle.color ?? '—'}</td>
                  {canEdit ? (
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void removeVehicle(vehicle.id)}
                        data-testid="vehicle-delete"
                        className="rounded-md border border-line px-2 py-0.5 text-[11px] font-semibold text-foreground hover:bg-primary/10 disabled:opacity-50"
                      >
                        Eliminar
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
