'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import {
  parsePercentToBps,
  type CsvRowError,
  type CsvUnitRow,
  type ImportSummary,
} from '@/modules/communities/import';

type Tower = { id: string; name: string };
type Unit = {
  id: string;
  code: string;
  tower_id: string | null;
  tower_name: string | null;
  floor: number | null;
  area_m2: number | null;
  coefficient_bps: number;
  status: string;
};
type Summary = { sumBps: number; totalBps: number; missingBps: number; ok: boolean };

type PreviewResponse = {
  preview: {
    rows: CsvUnitRow[];
    summary: ImportSummary;
    tolerance_bps: number;
  };
  errors: CsvRowError[];
  existing: { units: number; sum_bps: number; resulting_sum_bps: number };
};

type ImportApplied = {
  applied: boolean;
  result: {
    towers_created: number;
    units_created: number;
    people_created: number;
    owners_linked: number;
    coefficient_sum_bps: number;
  };
};

type ApiErrorBody = { error?: { message?: string; details?: { errors?: CsvRowError[] } } };

const CSV_EXAMPLE = `torre,unidad,área,coeficiente,propietario,email,teléfono
Torre A,A-101,95.50,25,Luis Pérez,luis@correo.com,+507 6000-1234
Torre A,A-102,90,25,,,
Torre B,B-101,85,25,Ana Ríos,ana@correo.com,
Torre B,B-102,80,25,,,`;

function formatPct(bps: number): string {
  return `${(bps / 100).toLocaleString('es-PA', { maximumFractionDigits: 2 })} %`;
}

async function postJson<T>(
  url: string,
  body: unknown,
): Promise<{ ok: boolean; data: T & ApiErrorBody }> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as T & ApiErrorBody;
  return { ok: response.ok, data };
}

export function StructureManager({
  communityId,
  communityName,
  towers,
  units,
  summary,
  role,
  canEdit,
}: {
  communityId: string;
  communityName: string;
  towers: Tower[];
  units: Unit[];
  summary: Summary;
  role: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [towerName, setTowerName] = useState('');
  const [towerError, setTowerError] = useState<string | null>(null);
  const [towerBusy, setTowerBusy] = useState(false);

  const [unitCode, setUnitCode] = useState('');
  const [unitTowerId, setUnitTowerId] = useState('');
  const [unitFloor, setUnitFloor] = useState('');
  const [unitArea, setUnitArea] = useState('');
  const [unitPct, setUnitPct] = useState('');
  const [unitError, setUnitError] = useState<string | null>(null);
  const [unitBusy, setUnitBusy] = useState(false);

  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [csvMessage, setCsvMessage] = useState<string | null>(null);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [csvBusy, setCsvBusy] = useState(false);

  async function addTower(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTowerError(null);
    setTowerBusy(true);
    try {
      const { ok, data } = await postJson<{ tower?: unknown }>(
        `/api/communities/${communityId}/towers`,
        { name: towerName },
      );
      if (!ok) {
        setTowerError(data.error?.message ?? 'No se pudo crear la torre');
        return;
      }
      setTowerName('');
      router.refresh();
    } finally {
      setTowerBusy(false);
    }
  }

  async function addUnit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setUnitError(null);
    let coefficientBps: number;
    try {
      coefficientBps = parsePercentToBps(unitPct);
    } catch (error) {
      setUnitError(error instanceof Error ? error.message : 'Coeficiente inválido');
      return;
    }
    setUnitBusy(true);
    try {
      const { ok, data } = await postJson<{ unit?: unknown }>(
        `/api/communities/${communityId}/units`,
        {
          code: unitCode,
          tower_id: unitTowerId || null,
          floor: unitFloor === '' ? null : Number(unitFloor),
          area_m2: unitArea === '' ? null : Number(unitArea),
          coefficient_bps: coefficientBps,
        },
      );
      if (!ok) {
        setUnitError(data.error?.message ?? 'No se pudo crear la unidad');
        return;
      }
      setUnitCode('');
      setUnitFloor('');
      setUnitArea('');
      setUnitPct('');
      router.refresh();
    } finally {
      setUnitBusy(false);
    }
  }

  async function runPreview() {
    setCsvError(null);
    setCsvMessage(null);
    setCsvBusy(true);
    try {
      const { ok, data } = await postJson<PreviewResponse>(
        `/api/communities/${communityId}/units/import`,
        { csv },
      );
      if (!ok) {
        setPreview(null);
        setCsvError(data.error?.message ?? 'No se pudo previsualizar el CSV');
        return;
      }
      setPreview(data);
    } finally {
      setCsvBusy(false);
    }
  }

  async function confirmImport() {
    setCsvError(null);
    setCsvMessage(null);
    setCsvBusy(true);
    try {
      const { ok, data } = await postJson<ImportApplied>(
        `/api/communities/${communityId}/units/import?confirm=true`,
        { csv },
      );
      if (!ok) {
        setCsvError(data.error?.message ?? 'No se pudo importar el CSV');
        return;
      }
      const result = data.result;
      setCsvMessage(
        `Importación lista: ${result.units_created} unidades, ${result.towers_created} torres nuevas, ${result.people_created} personas y ${result.owners_linked} propietarios vinculados.`,
      );
      setPreview(null);
      setCsv('');
      router.refresh();
    } finally {
      setCsvBusy(false);
    }
  }

  const badgeClass = summary.ok
    ? 'border-mint/40 bg-mint/10 text-mint'
    : summary.missingBps < 0
      ? 'border-coral/40 bg-coral/10 text-coral'
      : 'border-warn/40 bg-warn/10 text-warn';
  const badgeText = summary.ok
    ? 'Coeficientes 100 % ✓'
    : summary.missingBps > 0
      ? `Coeficientes ${formatPct(summary.sumBps)} · faltan ${formatPct(summary.missingBps)}`
      : `Coeficientes ${formatPct(summary.sumBps)} · excede ${formatPct(-summary.missingBps)}`;

  return (
    <div className="mx-auto max-w-5xl">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">Estructura</p>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-3xl tracking-tight">{communityName}</h1>
        <span
          data-testid="coefficient-badge"
          className={`rounded-full border px-3 py-1 text-xs font-semibold ${badgeClass}`}
        >
          {badgeText}
        </span>
      </div>
      <p className="mt-2 text-sm text-muted">
        Torres, unidades y coeficientes. La suma de coeficientes de la PH debe ser exactamente
        100 % para poder facturar.
      </p>

      {!canEdit ? (
        <p className="mt-5 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-warn">
          Tu rol ({role}) es de solo lectura sobre la estructura. Pide a un administrador que haga
          cambios.
        </p>
      ) : null}

      {canEdit ? (
        <div className="mt-6 grid gap-4 lg:grid-cols-2">
          <Card>
            <CardTitle>Agregar torre</CardTitle>
            <CardDescription>Ej. Torre A, Torre B o Edificio Principal.</CardDescription>
            <form onSubmit={addTower} className="mt-4 flex items-end gap-3" noValidate>
              <div className="flex-1">
                <Label htmlFor="tower-name">Nombre de la torre</Label>
                <Input
                  id="tower-name"
                  data-testid="tower-name"
                  value={towerName}
                  onChange={(event) => setTowerName(event.target.value)}
                  placeholder="Torre A"
                />
              </div>
              <Button type="submit" variant="outline" disabled={towerBusy || !towerName.trim()} data-testid="tower-add">
                {towerBusy ? 'Guardando…' : 'Agregar'}
              </Button>
            </form>
            {towerError ? (
              <p role="alert" className="mt-3 text-xs text-coral">
                {towerError}
              </p>
            ) : null}
            {towers.length > 0 ? (
              <p className="mt-4 text-xs text-muted">
                Torres: {towers.map((tower) => tower.name).join(' · ')}
              </p>
            ) : null}
          </Card>

          <Card>
            <CardTitle>Agregar unidad</CardTitle>
            <CardDescription>El coeficiente se ingresa en porcentaje (ej. 25 o 12.5).</CardDescription>
            <form onSubmit={addUnit} className="mt-4 grid gap-3 sm:grid-cols-2" noValidate>
              <div>
                <Label htmlFor="unit-code">Código</Label>
                <Input
                  id="unit-code"
                  data-testid="unit-code"
                  value={unitCode}
                  onChange={(event) => setUnitCode(event.target.value)}
                  placeholder="A-101"
                />
              </div>
              <div>
                <Label htmlFor="unit-tower">Torre</Label>
                <select
                  id="unit-tower"
                  data-testid="unit-tower"
                  value={unitTowerId}
                  onChange={(event) => setUnitTowerId(event.target.value)}
                  className="h-11 w-full rounded-md border border-line bg-background/60 px-3 text-sm text-foreground focus-visible:border-primary"
                >
                  <option value="">Sin torre</option>
                  {towers.map((tower) => (
                    <option key={tower.id} value={tower.id}>
                      {tower.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="unit-floor">Piso</Label>
                <Input
                  id="unit-floor"
                  data-testid="unit-floor"
                  inputMode="numeric"
                  value={unitFloor}
                  onChange={(event) => setUnitFloor(event.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="unit-area">Área m²</Label>
                <Input
                  id="unit-area"
                  data-testid="unit-area"
                  inputMode="decimal"
                  value={unitArea}
                  onChange={(event) => setUnitArea(event.target.value)}
                />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="unit-coefficient">Coeficiente (%)</Label>
                <Input
                  id="unit-coefficient"
                  data-testid="unit-coefficient"
                  inputMode="decimal"
                  value={unitPct}
                  onChange={(event) => setUnitPct(event.target.value)}
                  placeholder="25"
                />
              </div>
              <div className="sm:col-span-2">
                <Button type="submit" variant="outline" disabled={unitBusy || !unitCode.trim() || !unitPct.trim()} data-testid="unit-add">
                  {unitBusy ? 'Guardando…' : 'Agregar unidad'}
                </Button>
              </div>
            </form>
            {unitError ? (
              <p role="alert" className="mt-3 text-xs text-coral">
                {unitError}
              </p>
            ) : null}
          </Card>
        </div>
      ) : null}

      <Card className="mt-4">
        <CardTitle>Unidades ({units.length})</CardTitle>
        {units.length === 0 ? (
          <CardDescription className="mt-2">
            Aún no hay unidades. Agrégalas una por una o importa un CSV para cargar torres,
            propietarios y coeficientes de una vez.
          </CardDescription>
        ) : (
          <div className="mt-4 overflow-x-auto" tabIndex={0}>
            <table className="w-full text-left text-sm" data-testid="units-table">
              <thead className="text-[11px] uppercase tracking-wide text-muted">
                <tr>
                  <th className="pb-2 pr-3 font-semibold">Unidad</th>
                  <th className="pb-2 pr-3 font-semibold">Torre</th>
                  <th className="pb-2 pr-3 font-semibold">Piso</th>
                  <th className="pb-2 pr-3 font-semibold">Área</th>
                  <th className="pb-2 pr-3 font-semibold">Coeficiente</th>
                </tr>
              </thead>
              <tbody>
                {units.map((unit) => (
                  <tr key={unit.id} className="border-t border-line">
                    <td className="py-2 pr-3 font-semibold">{unit.code}</td>
                    <td className="py-2 pr-3 text-muted">{unit.tower_name ?? '—'}</td>
                    <td className="py-2 pr-3 text-muted">{unit.floor ?? '—'}</td>
                    <td className="py-2 pr-3 tabular-nums text-muted">
                      {unit.area_m2 === null ? '—' : `${unit.area_m2} m²`}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">{formatPct(unit.coefficient_bps)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {canEdit ? (
        <Card className="mt-4">
          <CardTitle>Importar CSV</CardTitle>
          <CardDescription>
            Columnas: torre, unidad, área, coeficiente, propietario, email, teléfono. Se valida todo
            antes de confirmar y la suma de coeficientes debe llegar al 100 %.
          </CardDescription>
          <div className="mt-4">
            <Label htmlFor="csv-input">Contenido CSV</Label>
            <textarea
              id="csv-input"
              data-testid="csv-input"
              value={csv}
              onChange={(event) => setCsv(event.target.value)}
              placeholder={CSV_EXAMPLE}
              rows={7}
              className="w-full rounded-md border border-line bg-background/60 px-3 py-2 font-mono text-xs text-foreground placeholder:text-muted/60 focus-visible:border-primary"
            />
          </div>
          <div className="mt-3 flex flex-wrap gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={runPreview}
              disabled={csvBusy || !csv.trim()}
              data-testid="csv-preview"
            >
              {csvBusy ? 'Procesando…' : 'Previsualizar'}
            </Button>
            <Button
              type="button"
              onClick={confirmImport}
              disabled={csvBusy || !preview || !preview.preview.summary.ready}
              data-testid="csv-confirm"
            >
              Confirmar importación
            </Button>
          </div>

          {csvError ? (
            <p role="alert" className="mt-3 rounded-md border border-coral/40 bg-coral/10 px-3 py-2 text-xs text-coral">
              {csvError}
            </p>
          ) : null}
          {csvMessage ? (
            <p role="status" className="mt-3 rounded-md border border-mint/40 bg-mint/10 px-3 py-2 text-xs text-mint">
              {csvMessage}
            </p>
          ) : null}

          {preview ? (
            <div className="mt-4 rounded-md border border-line bg-background/40 p-4" data-testid="csv-preview-panel">
              <p className="text-xs text-muted">
                Filas válidas: <span className="font-semibold text-foreground">{preview.preview.summary.validRows}</span>{' '}
                · Errores: <span className="font-semibold text-foreground">{preview.errors.length}</span> · Suma
                resultante:{' '}
                <span className="font-semibold text-foreground">
                  {formatPct(preview.existing.resulting_sum_bps)}
                </span>
                {preview.preview.summary.ready ? ' · lista para confirmar' : ' · revisa antes de confirmar'}
              </p>
              {preview.errors.length > 0 ? (
                <ul className="mt-3 space-y-1 text-xs text-coral">
                  {preview.errors.map((error, index) => (
                    <li key={`${error.line}-${error.code}-${index}`}>
                      Línea {error.line}
                      {error.field ? ` (${error.field})` : ''}: {error.message}
                    </li>
                  ))}
                </ul>
              ) : null}
              {preview.preview.rows.length > 0 ? (
                <div className="mt-3 overflow-x-auto" tabIndex={0}>
                  <table className="w-full text-left text-xs">
                    <thead className="text-[10px] uppercase tracking-wide text-muted">
                      <tr>
                        <th className="pb-1 pr-2">Unidad</th>
                        <th className="pb-1 pr-2">Torre</th>
                        <th className="pb-1 pr-2">Coef.</th>
                        <th className="pb-1 pr-2">Propietario</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.preview.rows.map((row) => (
                        <tr key={`${row.line}-${row.code}`} className="border-t border-line/60">
                          <td className="py-1 pr-2 font-semibold">{row.code}</td>
                          <td className="py-1 pr-2 text-muted">{row.tower}</td>
                          <td className="py-1 pr-2 tabular-nums">{formatPct(row.coefficientBps)}</td>
                          <td className="py-1 pr-2 text-muted">
                            {row.ownerName ?? row.ownerEmail ?? '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </div>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}
