import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { isSupabaseConfigured, supabaseEnv } from '@/lib/supabase/env';

const PROTECTED_PREFIXES = ['/admin', '/mi-espacio', '/mfa'];

/**
 * Refresca la sesión de Supabase en cada request y protege las rutas privadas.
 * Si Supabase no está configurado (build local sin .env), deja pasar para permitir
 * previsualizar la UI; en producción el entorno es obligatorio.
 */
export async function updateSession(request: NextRequest): Promise<NextResponse> {
  if (!isSupabaseConfigured()) {
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });
  const { url, anonKey } = supabaseEnv();

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookiesToSet) => {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError) {
    console.warn('[proxy] getUser error', pathname, userError.status, userError.message);
  }

  const { pathname, search } = request.nextUrl;
  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

  if (!user && isProtected) {
    console.warn(
      '[proxy] sin sesión → /login',
      pathname,
      'cookies:',
      request.cookies.getAll().map((cookie) => cookie.name).join(','),
    );
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = '/login';
    redirectUrl.search = `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(redirectUrl);
  }

  // FR-004: si la cuenta tiene un factor TOTP verificado, exige AAL2 antes de
  // entrar a rutas privadas (la propia /mfa queda exenta para evitar bucles).
  if (user && isProtected && pathname !== '/mfa' && !pathname.startsWith('/mfa/')) {
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.nextLevel === 'aal2' && aal.currentLevel !== 'aal2') {
      const mfaUrl = request.nextUrl.clone();
      mfaUrl.pathname = '/mfa';
      mfaUrl.search = `?next=${encodeURIComponent(pathname + search)}`;
      return NextResponse.redirect(mfaUrl);
    }
  }

  if (user && (pathname === '/login' || pathname === '/registro')) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = '/admin';
    redirectUrl.search = '';
    return NextResponse.redirect(redirectUrl);
  }

  return response;
}
