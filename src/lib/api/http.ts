import type { SupabaseClient, User } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { newRequestId, withRequestContext } from '@/lib/logger';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { DomainValidationError } from '@/modules/communities/communities';

export type ApiErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'DOMAIN_RULE'
  | 'UNAVAILABLE'
  | 'INTERNAL';

export interface ApiErrorBody {
  error: { code: ApiErrorCode; message: string; details?: unknown };
}

export function apiError(
  status: number,
  code: ApiErrorCode,
  message: string,
  details?: unknown,
): NextResponse<ApiErrorBody> {
  return NextResponse.json(
    { error: { code, message, ...(details !== undefined ? { details } : {}) } },
    { status },
  );
}

export interface ApiContext {
  supabase: SupabaseClient;
  user: User;
  requestId: string;
  log: ReturnType<typeof withRequestContext>;
}

/**
 * Exige sesión Supabase y devuelve el cliente con RLS activo + logger con
 * request-id. Si el entorno no tiene Supabase, responde 503.
 */
export async function requireApiContext(
  request: Request,
  component: string,
): Promise<{ ok: true; ctx: ApiContext } | { ok: false; response: NextResponse }> {
  const requestId = request.headers.get('x-request-id') ?? newRequestId();
  const log = withRequestContext(component, { requestId });

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return {
      ok: false,
      response: apiError(503, 'UNAVAILABLE', 'Supabase no está configurado en este entorno'),
    };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return {
      ok: false,
      response: apiError(401, 'UNAUTHENTICATED', 'Debes iniciar sesión'),
    };
  }

  return { ok: true, ctx: { supabase, user, requestId, log } };
}

export async function readJsonBody<T>(
  request: Request,
): Promise<{ ok: true; data: T } | { ok: false; response: NextResponse }> {
  try {
    const data = (await request.json()) as T;
    if (data === null || typeof data !== 'object') {
      return { ok: false, response: apiError(400, 'VALIDATION_ERROR', 'El cuerpo debe ser un objeto JSON') };
    }
    return { ok: true, data };
  } catch {
    return { ok: false, response: apiError(400, 'VALIDATION_ERROR', 'El cuerpo debe ser JSON válido') };
  }
}

export function jsonOk<T>(body: T, requestId: string, status = 200): NextResponse<T> {
  return NextResponse.json(body, { status, headers: { 'x-request-id': requestId } });
}

/**
 * Origen público de la app para construir enlaces absolutos (p. ej. invitaciones).
 * Prefiere APP_URL; si no existe, usa el header Host (Next dev puede reconstruir
 * request.url con `localhost` aunque el navegador esté en 127.0.0.1).
 */
export function publicOrigin(request: Request): string {
  const configured = process.env.APP_URL;
  if (configured) return configured.replace(/\/$/, '');
  const host = request.headers.get('host');
  if (host) {
    const proto = request.headers.get('x-forwarded-proto') ?? 'http';
    return `${proto}://${host}`;
  }
  return new URL(request.url).origin;
}

type DbErrorLike = { message?: string; code?: string | null } | null | undefined;

export interface ClassifiedError {
  status: number;
  code: ApiErrorCode;
  message: string;
}

/** Traduce errores de Postgres/PostgREST a los códigos del contrato HTTP. */
export function classifyDbError(error: DbErrorLike): ClassifiedError {
  const message = error?.message ?? 'No se pudo completar la operación';
  const pgCode = error?.code ?? '';
  const clean = (text: string) => text.replace(/^[A-Z_]+:\s*/, '');

  if (/INVITATION_NOT_FOUND/i.test(message)) {
    return { status: 404, code: 'NOT_FOUND', message: 'Invitación no encontrada' };
  }
  if (/INVITATION_EMAIL_MISMATCH/i.test(message)) {
    return { status: 403, code: 'FORBIDDEN', message: 'La invitación fue emitida para otro correo' };
  }
  if (/INVITATION_ALREADY_USED/i.test(message)) {
    return { status: 409, code: 'CONFLICT', message: 'La invitación ya fue utilizada' };
  }
  if (/INVITATION_EXPIRED/i.test(message)) {
    return { status: 409, code: 'CONFLICT', message: 'La invitación expiró' };
  }
  if (/AUTH_REQUIRED/i.test(message) || pgCode === 'PGRST301') {
    return { status: 401, code: 'UNAUTHENTICATED', message: 'Debes iniciar sesión' };
  }
  if (pgCode === '42501' || /^FORBIDDEN|row-level security|permission denied/i.test(message)) {
    return { status: 403, code: 'FORBIDDEN', message: 'No tienes permiso para esta acción' };
  }
  if (pgCode === 'PGRST116' || pgCode === 'P0002') {
    return { status: 404, code: 'NOT_FOUND', message: 'Recurso no encontrado' };
  }
  if (pgCode === '23505' || /^IMPORT_CONFLICT|duplicate key/i.test(message)) {
    return { status: 409, code: 'CONFLICT', message: clean(message) };
  }
  if (
    pgCode === '23514' ||
    pgCode === '23503' ||
    pgCode === '22023' ||
    /^(VALIDATION_ERROR|DOMAIN_RULE|COEFFICIENT_SUM_INVALID|IMPORT_INVALID|INVITATION_TERMS_REQUIRED|INVITATION_INVALID)/i.test(
      message,
    )
  ) {
    return { status: 422, code: 'DOMAIN_RULE', message: clean(message) };
  }
  if (pgCode === '22P02') {
    return { status: 400, code: 'VALIDATION_ERROR', message: 'Formato de datos inválido' };
  }
  return { status: 500, code: 'INTERNAL', message: 'Error interno del servidor' };
}

/** Convierte cualquier error (de dominio o de base de datos) en respuesta HTTP. */
export function errorResponse(error: unknown): NextResponse<ApiErrorBody> {
  if (error instanceof DomainValidationError) {
    return apiError(422, 'DOMAIN_RULE', error.message, { field: error.field });
  }
  if (error && typeof error === 'object' && 'message' in error) {
    const classified = classifyDbError(error as DbErrorLike);
    return apiError(classified.status, classified.code, classified.message);
  }
  return apiError(500, 'INTERNAL', 'Error interno del servidor');
}
