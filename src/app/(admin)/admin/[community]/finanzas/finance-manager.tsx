'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { formatCents, parseCents, type Currency } from '@/lib/money';
import { requiredReserveCents } from '@/modules/billing/budget';

export type FinancePeriod = {
  id: string;
  period: string;
  status: string;
  due_date: string;
  issued_at: string | null;
  charges_count: number;
  total_cents: number;
};

export type FinanceCharge = {
  id: string;
  folio: string;
  kind: string;
  description: string;
  amount_cents: number;
  due_date: string;
  status: string;
  unit_code: string | null;
};

export type FinanceUnit = { id: string; code: string; coefficient_bps: number };

export type FinanceBudgetLine = {
  category: string;
  kind: string;
  annual_cents: number;
  monthly_cents: number;
};

export type FinanceBudget = {
  id: string;
  year: number;
  reserve_annual_cents: number;
  lines: FinanceBudgetLine[];
} | null;

type ApiErrorBody = { error?: { message?: string } };

const CHARGE_KIND_LABELS: Record<string, string> = {
  extraordinary: 'Cuota extraordinaria',
  fine: 'Multa',
  service: 'Servicio',
  other: 'Otro',
};

const STATUS_LABELS: Record<string, string> = {
  draft: 'Borrador',
  issued: 'Emitido',
  closed: 'Cerrado',
  open: 'Pendiente',
  partial: 'Parcial',
  paid: 'Pagado',
  void: 'Anulado',
};

type ExpenseRow = { category: string; amount: string };

async function postJson<T>(url: string, body: unknown): Promise<{ ok: boolean; data: T & ApiErrorBody }> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as T & ApiErrorBody;
  return { ok: response.ok, data };
}

async function putJson<T>(url: string, body: unknown): Promise<{ ok: boolean; data: T & ApiErrorBody }> {
  const response = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as T & ApiErrorBody;
  return { ok: response.ok, data };
}

function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2);
}

export function FinanceManager({
  communityId,
  communityName,
  currency,
  dueDay,
  lateFeeBps,
  reserveRateBps,
  canEdit,
  defaultPeriod,
  defaultYear,
  periods,
  latestPeriod,
  latestCharges,
  units,
  budget,
}: {
  communityId: string;
  communityName: string;
  currency: Currency;
  dueDay: number;
  lateFeeBps: number;
  reserveRateBps: number;
  canEdit: boolean;
  defaultPeriod: string;
  defaultYear: number;
  periods: FinancePeriod[];
  latestPeriod: { id: string; period: string } | null;
  latestCharges: FinanceCharge[];
  units: FinanceUnit[];
  budget: FinanceBudget;
}) {
  const router = useRouter();

  const [period, setPeriod] = useState(defaultPeriod);
  const [ordinaryTotal, setOrdinaryTotal] = useState('');
  const [issueBusy, setIssueBusy] = useState(false);
  const [issueMessage, setIssueMessage] = useState<string | null>(null);
  const [issueError, setIssueError] = useState<string | null>(null);

  const [lateBusy, setLateBusy] = useState(false);
  const [lateMessage, setLateMessage] = useState<string | null>(null);
  const [lateError, setLateError] = useState<string | null>(null);

  const [chargeKind, setChargeKind] = useState('extraordinary');
  const [chargeDescription, setChargeDescription] = useState('');
  const [chargeAmount, setChargeAmount] = useState('');
  const [chargeUnitId, setChargeUnitId] = useState('');
  const [chargeBusy, setChargeBusy] = useState(false);
  const [chargeMessage, setChargeMessage] = useState<string | null>(null);
  const [chargeError, setChargeError] = useState<string | null>(null);

  const [budgetYear, setBudgetYear] = useState(String(defaultYear));
  const [budgetIncome, setBudgetIncome] = useState(() => {
    const income = budget?.lines.find((line) => line.kind === 'income');
    return income ? centsToInput(income.annual_cents) : '';
  });
  const [expenseRows, setExpenseRows] = useState<ExpenseRow[]>(() => {
    const existing = (budget?.lines ?? [])
      .filter((line) => line.kind === 'expense')
      .map((line) => ({ category: line.category, amount: centsToInput(line.annual_cents) }));
    return existing.length > 0
      ? existing
      : [
          { category: 'Vigilancia', amount: '' },
          { category: 'Mantenimiento', amount: '' },
        ];
  });
  const [budgetBusy, setBudgetBusy] = useState(false);
  const [budgetMessage, setBudgetMessage] = useState<string | null>(null);
  const [budgetError, setBudgetError] = useState<string | null>(null);

  function safeCents(value: string): number | null {
    try {
      return parseCents(value);
    } catch {
      return null;
    }
  }

  const incomeCents = safeCents(budgetIncome);
  const requiredReserve = incomeCents !== null ? requiredReserveCents(incomeCents, reserveRateBps) : 0;

  async function issueBilling(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIssueError(null);
    setIssueMessage(null);
    const total = safeCents(ordinaryTotal);
    if (total === null || total <= 0) {
      setIssueError('Ingresa un monto ordinario válido, por ejemplo 400.00');
      return;
    }
    setIssueBusy(true);
    try {
      const created = await postJson<{ period?: { id?: string } }>(
        `/api/communities/${communityId}/billing-periods`,
        { period },
      );
      if (!created.ok || !created.data.period?.id) {
        setIssueError(created.data.error?.message ?? 'No se pudo crear el período');
        return;
      }
      const issued = await postJson<{
        charges_created?: number;
        skipped_existing?: number;
        total_cents?: number;
        ordinary_total_cents?: number;
        reserve_total_cents?: number;
        replayed?: boolean;
      }>(`/api/communities/${communityId}/billing-periods/${created.data.period.id}/issue`, {
        ordinary_total_cents: total,
      });
      if (!issued.ok) {
        setIssueError(issued.data.error?.message ?? 'No se pudo emitir la facturación');
        return;
      }
      if (issued.data.replayed) {
        setIssueMessage(
          `El período ${period} ya estaba emitido (${issued.data.skipped_existing ?? 0} cargos existentes).`,
        );
      } else {
        setIssueMessage(
          `Facturación ${period} emitida: ${issued.data.charges_created ?? 0} cargos por ${formatCents(
            Number(issued.data.total_cents ?? 0),
            currency,
          )} (cuotas ${formatCents(Number(issued.data.ordinary_total_cents ?? 0), currency)} + fondo ${formatCents(
            Number(issued.data.reserve_total_cents ?? 0),
            currency,
          )}).`,
        );
      }
      setOrdinaryTotal('');
      router.refresh();
    } finally {
      setIssueBusy(false);
    }
  }

  async function runLateFees() {
    setLateError(null);
    setLateMessage(null);
    setLateBusy(true);
    try {
      const result = await postJson<{ fees_created?: number; total_cents?: number; replayed?: boolean }>(
        `/api/communities/${communityId}/late-fees/run`,
        {},
      );
      if (!result.ok) {
        setLateError(result.data.error?.message ?? 'No se pudieron ejecutar los recargos');
        return;
      }
      if (result.data.replayed) {
        setLateMessage(`La corrida de hoy ya se había ejecutado (${result.data.fees_created ?? 0} recargos).`);
      } else {
        setLateMessage(
          `Recargos por mora: ${result.data.fees_created ?? 0} cargos por ${formatCents(
            Number(result.data.total_cents ?? 0),
            currency,
          )}.`,
        );
      }
      router.refresh();
    } finally {
      setLateBusy(false);
    }
  }

  async function addManualCharge(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setChargeError(null);
    setChargeMessage(null);
    const amount = safeCents(chargeAmount);
    if (amount === null || amount <= 0) {
      setChargeError('Ingresa un monto válido, por ejemplo 40.00');
      return;
    }
    setChargeBusy(true);
    try {
      const result = await postJson<{ charge?: { charges_created?: number; total_cents?: number } }>(
        `/api/communities/${communityId}/charges`,
        {
          kind: chargeKind,
          description: chargeDescription,
          amount_cents: amount,
          unit_id: chargeUnitId || null,
        },
      );
      if (!result.ok) {
        setChargeError(result.data.error?.message ?? 'No se pudo crear el cargo');
        return;
      }
      setChargeMessage(
        `Cargo creado: ${result.data.charge?.charges_created ?? 0} cargos por ${formatCents(
          amount,
          currency,
        )}.`,
      );
      setChargeDescription('');
      setChargeAmount('');
      router.refresh();
    } finally {
      setChargeBusy(false);
    }
  }

  async function saveBudget(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBudgetError(null);
    setBudgetMessage(null);
    const year = Number(budgetYear);
    if (!Number.isInteger(year) || year < 2020 || year > 2100) {
      setBudgetError('Ingresa un año válido (2020–2100)');
      return;
    }
    if (incomeCents === null) {
      setBudgetError('Ingresa los ingresos anuales por cuotas ordinarias');
      return;
    }
    const lines: Array<{ category: string; kind: string; annual_cents: number }> = [
      { category: 'Cuotas ordinarias', kind: 'income', annual_cents: incomeCents },
      { category: 'Fondo para Imprevistos', kind: 'reserve', annual_cents: requiredReserve },
    ];
    for (const row of expenseRows) {
      if (row.category.trim() === '' && row.amount.trim() === '') continue;
      const amount = safeCents(row.amount);
      if (row.category.trim().length < 2) {
        setBudgetError('Cada gasto necesita una categoría de al menos 2 caracteres');
        return;
      }
      if (amount === null) {
        setBudgetError(`Monto inválido para "${row.category.trim()}"`);
        return;
      }
      lines.push({ category: row.category.trim(), kind: 'expense', annual_cents: amount });
    }
    setBudgetBusy(true);
    try {
      const result = await putJson<{ budget?: { year?: number; reserve_annual_cents?: number } }>(
        `/api/communities/${communityId}/budget`,
        { year, reserve_annual_cents: requiredReserve, lines },
      );
      if (!result.ok) {
        setBudgetError(result.data.error?.message ?? 'No se pudo guardar el presupuesto');
        return;
      }
      setBudgetMessage(
        `Presupuesto ${year} guardado. Fondo para Imprevistos: ${formatCents(requiredReserve, currency)} (${(
          reserveRateBps / 100
        ).toFixed(2)} % de los ingresos).`,
      );
      router.refresh();
    } finally {
      setBudgetBusy(false);
    }
  }

  const effectiveLatePct = Math.min(lateFeeBps, 2000) / 100;
  const effectiveReservePct = Math.max(reserveRateBps, 100) / 100;

  return (
    <div className="mx-auto max-w-5xl">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
        {communityName} · Finanzas
      </p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">Finanzas y facturación</h1>
      <p className="mt-2 text-sm text-muted">
        Emite la facturación mensual (cuota ordinaria + Fondo para Imprevistos), registra cargos,
        calcula recargos por mora y define el presupuesto anual. Todo queda en el libro mayor.
      </p>

      {!canEdit ? (
        <p
          className="mt-4 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-warn"
          data-testid="finance-readonly-banner"
        >
          Tu rol es de solo lectura sobre las finanzas de la comunidad.
        </p>
      ) : null}

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardTitle>Emitir facturación mensual</CardTitle>
          <CardDescription>
            Vence el día {dueDay} de cada mes · Fondo para Imprevistos {effectiveReservePct} % ·
            Recargo por mora {effectiveLatePct} % (tope legal 20 %).
          </CardDescription>
          <form className="mt-4 space-y-3" onSubmit={issueBilling}>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="period">Período (YYYY-MM)</Label>
                <Input
                  id="period"
                  data-testid="period-input"
                  value={period}
                  onChange={(event) => setPeriod(event.target.value)}
                  placeholder="2026-01"
                  disabled={!canEdit}
                  required
                />
              </div>
              <div>
                <Label htmlFor="ordinary-total">Cuota ordinaria total ({currency === 'PAB' ? 'B/.' : 'US$'})</Label>
                <Input
                  id="ordinary-total"
                  data-testid="ordinary-total-input"
                  value={ordinaryTotal}
                  onChange={(event) => setOrdinaryTotal(event.target.value)}
                  placeholder="400.00"
                  inputMode="decimal"
                  disabled={!canEdit}
                  required
                />
              </div>
            </div>
            <Button type="submit" data-testid="issue-submit" disabled={!canEdit || issueBusy}>
              {issueBusy ? 'Emitiendo…' : 'Emitir facturación'}
            </Button>
            {issueError ? (
              <p className="text-sm text-coral" data-testid="issue-error" role="alert">
                {issueError}
              </p>
            ) : null}
            {issueMessage ? (
              <p className="text-sm text-mint" data-testid="issue-message" role="status">
                {issueMessage}
              </p>
            ) : null}
          </form>
        </Card>

        <Card>
          <CardTitle>Recargos por mora</CardTitle>
          <CardDescription>
            Calcula el recargo configurado ({effectiveLatePct} %, tope 20 %) sobre los cargos
            vencidos hasta hoy en hora de Panamá. Es idempotente por fecha de corte.
          </CardDescription>
          <div className="mt-4">
            <Button
              type="button"
              variant="outline"
              data-testid="late-fees-submit"
              onClick={runLateFees}
              disabled={!canEdit || lateBusy}
            >
              {lateBusy ? 'Calculando…' : 'Ejecutar recargos por mora'}
            </Button>
          </div>
          {lateError ? (
            <p className="mt-3 text-sm text-coral" data-testid="late-fees-error" role="alert">
              {lateError}
            </p>
          ) : null}
          {lateMessage ? (
            <p className="mt-3 text-sm text-mint" data-testid="late-fees-message" role="status">
              {lateMessage}
            </p>
          ) : null}
        </Card>

        <Card>
          <CardTitle>Cargo manual</CardTitle>
          <CardDescription>
            Cuota extraordinaria, multa, servicio u otro. Sin unidad se reparte entre todas por
            coeficiente.
          </CardDescription>
          <form className="mt-4 space-y-3" onSubmit={addManualCharge}>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="charge-kind">Tipo</Label>
                <select
                  id="charge-kind"
                  data-testid="charge-kind-select"
                  className="mt-1 w-full rounded-md border border-line bg-surface px-2.5 py-2 text-sm text-foreground"
                  value={chargeKind}
                  onChange={(event) => setChargeKind(event.target.value)}
                  disabled={!canEdit}
                >
                  {Object.entries(CHARGE_KIND_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="charge-unit">Unidad</Label>
                <select
                  id="charge-unit"
                  data-testid="charge-unit-select"
                  className="mt-1 w-full rounded-md border border-line bg-surface px-2.5 py-2 text-sm text-foreground"
                  value={chargeUnitId}
                  onChange={(event) => setChargeUnitId(event.target.value)}
                  disabled={!canEdit}
                >
                  <option value="">Todas las unidades (por coeficiente)</option>
                  {units.map((unit) => (
                    <option key={unit.id} value={unit.id}>
                      {unit.code}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="charge-description">Descripción</Label>
                <Input
                  id="charge-description"
                  data-testid="charge-description-input"
                  value={chargeDescription}
                  onChange={(event) => setChargeDescription(event.target.value)}
                  placeholder="Reparación de ascensor"
                  disabled={!canEdit}
                  required
                />
              </div>
              <div>
                <Label htmlFor="charge-amount">Monto total</Label>
                <Input
                  id="charge-amount"
                  data-testid="charge-amount-input"
                  value={chargeAmount}
                  onChange={(event) => setChargeAmount(event.target.value)}
                  placeholder="40.00"
                  inputMode="decimal"
                  disabled={!canEdit}
                  required
                />
              </div>
            </div>
            <Button type="submit" data-testid="charge-submit" disabled={!canEdit || chargeBusy}>
              {chargeBusy ? 'Creando…' : 'Crear cargo'}
            </Button>
            {chargeError ? (
              <p className="text-sm text-coral" data-testid="charge-error" role="alert">
                {chargeError}
              </p>
            ) : null}
            {chargeMessage ? (
              <p className="text-sm text-mint" data-testid="charge-message" role="status">
                {chargeMessage}
              </p>
            ) : null}
          </form>
        </Card>

        <Card>
          <CardTitle>Presupuesto anual y Fondo para Imprevistos</CardTitle>
          <CardDescription>
            El fondo debe ser al menos el {effectiveReservePct} % de los ingresos anuales (Ley 284
            de 2022). Se calcula automáticamente.
          </CardDescription>
          <form className="mt-4 space-y-3" onSubmit={saveBudget}>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="budget-year">Año</Label>
                <Input
                  id="budget-year"
                  data-testid="budget-year-input"
                  value={budgetYear}
                  onChange={(event) => setBudgetYear(event.target.value)}
                  inputMode="numeric"
                  disabled={!canEdit}
                  required
                />
              </div>
              <div>
                <Label htmlFor="budget-income">Ingresos anuales por cuotas</Label>
                <Input
                  id="budget-income"
                  data-testid="budget-income-input"
                  value={budgetIncome}
                  onChange={(event) => setBudgetIncome(event.target.value)}
                  placeholder="4800.00"
                  inputMode="decimal"
                  disabled={!canEdit}
                  required
                />
              </div>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-muted">Gastos anuales por categoría</p>
              <div className="mt-2 space-y-2">
                {expenseRows.map((row, index) => (
                  <div key={index} className="grid grid-cols-[1fr_130px_auto] gap-2">
                    <Input
                      aria-label={`Categoría de gasto ${index + 1}`}
                      data-testid={`budget-expense-category-${index}`}
                      value={row.category}
                      onChange={(event) =>
                        setExpenseRows((rows) =>
                          rows.map((item, i) =>
                            i === index ? { ...item, category: event.target.value } : item,
                          ),
                        )
                      }
                      placeholder="Categoría"
                      disabled={!canEdit}
                    />
                    <Input
                      aria-label={`Monto anual de gasto ${index + 1}`}
                      data-testid={`budget-expense-amount-${index}`}
                      value={row.amount}
                      onChange={(event) =>
                        setExpenseRows((rows) =>
                          rows.map((item, i) =>
                            i === index ? { ...item, amount: event.target.value } : item,
                          ),
                        )
                      }
                      placeholder="0.00"
                      inputMode="decimal"
                      disabled={!canEdit}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setExpenseRows((rows) => rows.filter((_, i) => i !== index))}
                      disabled={!canEdit || expenseRows.length <= 1}
                    >
                      Quitar
                    </Button>
                  </div>
                ))}
              </div>
              <Button
                type="button"
                variant="ghost"
                className="mt-2"
                onClick={() => setExpenseRows((rows) => [...rows, { category: '', amount: '' }])}
                disabled={!canEdit}
              >
                + Agregar gasto
              </Button>
            </div>
            <p className="text-sm text-muted" data-testid="budget-required">
              Fondo para Imprevistos requerido: {formatCents(requiredReserve, currency)}
            </p>
            <Button type="submit" data-testid="budget-submit" disabled={!canEdit || budgetBusy}>
              {budgetBusy ? 'Guardando…' : 'Guardar presupuesto'}
            </Button>
            {budgetError ? (
              <p className="text-sm text-coral" data-testid="budget-error" role="alert">
                {budgetError}
              </p>
            ) : null}
            {budgetMessage ? (
              <p className="text-sm text-mint" data-testid="budget-message" role="status">
                {budgetMessage}
              </p>
            ) : null}
          </form>
        </Card>
      </div>

      <section className="mt-8">
        <h2 className="font-serif text-xl tracking-tight">Períodos de facturación</h2>
        {periods.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Aún no hay períodos emitidos.</p>
        ) : (
          <div className="mt-3 overflow-x-auto rounded-lg border border-line" tabIndex={0}>
            <table className="w-full text-left text-sm" data-testid="periods-table">
              <thead className="bg-surface/70 text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-3 py-2">Período</th>
                  <th className="px-3 py-2">Estado</th>
                  <th className="px-3 py-2">Vence</th>
                  <th className="px-3 py-2 text-right">Cargos</th>
                  <th className="px-3 py-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {periods.map((row) => (
                  <tr key={row.id} className="border-t border-line/70" data-testid="period-row">
                    <td className="px-3 py-2 font-mono text-xs">{row.period}</td>
                    <td className="px-3 py-2">{STATUS_LABELS[row.status] ?? row.status}</td>
                    <td className="px-3 py-2 font-mono text-xs">{row.due_date}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{row.charges_count}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatCents(row.total_cents, currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="mt-8">
        <h2 className="font-serif text-xl tracking-tight">
          Cargos {latestPeriod ? `· período ${latestPeriod.period}` : 'recientes'}
        </h2>
        {latestCharges.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Sin cargos en el período más reciente.</p>
        ) : (
          <div className="mt-3 overflow-x-auto rounded-lg border border-line" tabIndex={0}>
            <table className="w-full text-left text-sm" data-testid="charges-table">
              <thead className="bg-surface/70 text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-3 py-2">Folio</th>
                  <th className="px-3 py-2">Unidad</th>
                  <th className="px-3 py-2">Concepto</th>
                  <th className="px-3 py-2">Vence</th>
                  <th className="px-3 py-2">Estado</th>
                  <th className="px-3 py-2 text-right">Monto</th>
                </tr>
              </thead>
              <tbody>
                {latestCharges.map((charge) => (
                  <tr key={charge.id} className="border-t border-line/70" data-testid="charge-row">
                    <td className="px-3 py-2 font-mono text-xs">{charge.folio}</td>
                    <td className="px-3 py-2">{charge.unit_code ?? '—'}</td>
                    <td className="px-3 py-2">{charge.description}</td>
                    <td className="px-3 py-2 font-mono text-xs">{charge.due_date}</td>
                    <td className="px-3 py-2">{STATUS_LABELS[charge.status] ?? charge.status}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatCents(charge.amount_cents, currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
