/**
 * Planes SaaS por unidad/mes (FR-060): Free (hasta 15 unidades), Pro
 * (US$ 1,20/unidad/mes) y Volumen (US$ 0,90/unidad/mes desde 100 unidades).
 * La prueba de 30 días equivale a Pro sin cargo. Montos en centavos.
 */

export type SaasPlan = 'free' | 'pro' | 'volume';

export interface PlanSpec {
  id: SaasPlan;
  name: string;
  pricePerUnitCents: number;
  unitLimit: number | null;
  minUnits: number;
  features: string[];
}

export const PLAN_CATALOG: Record<SaasPlan, PlanSpec> = {
  free: {
    id: 'free',
    name: 'Free',
    pricePerUnitCents: 0,
    unitLimit: 15,
    minUnits: 0,
    features: ['Hasta 15 unidades', 'Portal del residente', 'PQRS, reservas y comunicados'],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    pricePerUnitCents: 120,
    unitLimit: null,
    minUnits: 0,
    features: ['Unidades ilimitadas', 'Copiloto IA y asistente', 'Facturación electrónica'],
  },
  volume: {
    id: 'volume',
    name: 'Volumen',
    pricePerUnitCents: 90,
    unitLimit: null,
    minUnits: 100,
    features: ['Desde 100 unidades', 'Precio preferente por unidad'],
  },
};

export const SAAS_PLANS = Object.keys(PLAN_CATALOG) as SaasPlan[];
export const TRIAL_DAYS = 30;
export const FREE_UNIT_LIMIT = 15;

export function isSaasPlan(value: unknown): value is SaasPlan {
  return typeof value === 'string' && (SAAS_PLANS as string[]).includes(value);
}

export interface SubscriptionInput {
  plan: SaasPlan;
  status: string;
  trialEndsAt: string | null;
  activeUnits: number;
  now: Date;
}

export interface SubscriptionSummary {
  plan: SaasPlan;
  effectivePlan: SaasPlan;
  inTrial: boolean;
  trialDaysLeft: number | null;
  activeUnits: number;
  unitLimit: number | null;
  monthlyFeeCents: number;
  overLimit: boolean;
  belowMinimumUnits: boolean;
  canAddUnits: boolean;
}

/** Resumen de suscripción; paridad con la RPC `community_subscription`. */
export function computeSubscription(input: SubscriptionInput): SubscriptionSummary {
  const activeUnits = Number.isInteger(input.activeUnits) && input.activeUnits >= 0 ? input.activeUnits : 0;
  const trialEndMs = input.trialEndsAt ? Date.parse(input.trialEndsAt) : null;
  const inTrial =
    input.status === 'trial' && (trialEndMs === null || Number.isNaN(trialEndMs) || trialEndMs > input.now.getTime());
  const effectivePlan: SaasPlan = inTrial ? 'pro' : input.plan;
  const unitLimit = inTrial ? null : PLAN_CATALOG[input.plan].unitLimit;
  const monthlyFeeCents = inTrial
    ? 0
    : PLAN_CATALOG[input.plan].pricePerUnitCents * activeUnits;
  const trialDaysLeft =
    inTrial && trialEndMs !== null && !Number.isNaN(trialEndMs)
      ? Math.max(0, Math.ceil((trialEndMs - input.now.getTime()) / 86_400_000))
      : null;
  const overLimit = unitLimit !== null && activeUnits > unitLimit;
  const belowMinimumUnits = !inTrial && input.plan === 'volume' && activeUnits < PLAN_CATALOG.volume.minUnits;
  return {
    plan: input.plan,
    effectivePlan,
    inTrial,
    trialDaysLeft,
    activeUnits,
    unitLimit,
    monthlyFeeCents,
    overLimit,
    belowMinimumUnits,
    canAddUnits: unitLimit === null || activeUnits < unitLimit,
  };
}

export function planLabel(plan: SaasPlan): string {
  return PLAN_CATALOG[plan]?.name ?? plan;
}
