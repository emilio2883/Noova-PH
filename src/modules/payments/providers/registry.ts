/**
 * Selección de proveedor de pago según entorno (FR-026): el dominio nunca
 * importa un PSP concreto, solo pide un `PaymentProvider` a este registro.
 */
import { MockProvider } from '@/modules/payments/providers/mock';
import {
  PagueloFacilProvider,
  paguelofacilConfigFromEnv,
} from '@/modules/payments/providers/paguelofacil';
import { YappyProvider, yappyConfigFromEnv } from '@/modules/payments/providers/yappy';
import {
  ProviderNotConfiguredError,
  type EnvLike,
  type FetchLike,
  type PaymentProvider,
} from '@/modules/payments/providers/types';

export const ONLINE_PROVIDER_IDS = ['mock', 'yappy', 'paguelofacil'] as const;
export type OnlineProviderId = (typeof ONLINE_PROVIDER_IDS)[number];

export interface ProviderDeps {
  env?: EnvLike;
  fetchImpl?: FetchLike;
  appUrl?: string;
}

/** El PSP simulado solo se permite fuera de producción o con ALLOW_MOCK_PAYMENTS=1. */
export function isMockPaymentsAllowed(env: EnvLike = process.env): boolean {
  return env.NODE_ENV !== 'production' || env.ALLOW_MOCK_PAYMENTS === '1';
}

export function getProvider(id: string, deps: ProviderDeps = {}): PaymentProvider {
  const env = deps.env ?? process.env;
  if (id === 'mock') {
    if (!isMockPaymentsAllowed(env)) {
      throw new ProviderNotConfiguredError('El proveedor de pruebas (mock) está deshabilitado en producción');
    }
    return new MockProvider({ secret: env.MOCK_PSP_SECRET, appUrl: deps.appUrl ?? env.APP_URL });
  }
  if (id === 'yappy') {
    const config = yappyConfigFromEnv(env);
    if (!config) {
      throw new ProviderNotConfiguredError(
        'Yappy no está configurado (YAPPY_MERCHANT_ID, YAPPY_SECRET, YAPPY_API_URL)',
      );
    }
    return new YappyProvider({ ...config, fetchImpl: deps.fetchImpl });
  }
  if (id === 'paguelofacil') {
    const config = paguelofacilConfigFromEnv(env);
    if (!config) {
      throw new ProviderNotConfiguredError(
        'PagueloFácil no está configurado (PAGUELOFACIL_MERCHANT_ID, PAGUELOFACIL_SECRET, PAGUELOFACIL_API_URL)',
      );
    }
    return new PagueloFacilProvider({ ...config, fetchImpl: deps.fetchImpl });
  }
  throw new ProviderNotConfiguredError(`Proveedor de pago desconocido: ${id}`);
}

/** Proveedor por defecto: PAYMENTS_PROVIDER explícito o el primer PSP configurado. */
export function defaultProviderId(env: EnvLike = process.env): OnlineProviderId | null {
  const forced = env.PAYMENTS_PROVIDER?.trim();
  if (forced) {
    return (ONLINE_PROVIDER_IDS as readonly string[]).includes(forced)
      ? (forced as OnlineProviderId)
      : null;
  }
  if (env.YAPPY_MERCHANT_ID && env.YAPPY_SECRET && env.YAPPY_API_URL) return 'yappy';
  if (env.PAGUELOFACIL_MERCHANT_ID && env.PAGUELOFACIL_SECRET && env.PAGUELOFACIL_API_URL) {
    return 'paguelofacil';
  }
  if (isMockPaymentsAllowed(env)) return 'mock';
  return null;
}

export function resolveProvider(
  requested: string | null | undefined,
  deps: ProviderDeps = {},
): PaymentProvider {
  const env = deps.env ?? process.env;
  const id = requested && requested.trim() !== '' ? requested.trim() : defaultProviderId(env);
  if (!id) throw new ProviderNotConfiguredError('No hay un PSP configurado');
  return getProvider(id, deps);
}
