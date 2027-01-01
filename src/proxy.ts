import { NextResponse, type NextRequest } from 'next/server';
import { clientKeyFromHeaders, enforceRateLimit } from '@/lib/security/rate-limit';
import { updateSession } from '@/lib/supabase/middleware';

export async function proxy(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith('/api/')) {
    const outcome = enforceRateLimit({
      pathname: request.nextUrl.pathname,
      clientKey: clientKeyFromHeaders((name) => request.headers.get(name)),
    });
    if (outcome && !outcome.allowed) {
      return NextResponse.json(
        {
          error: {
            code: 'RATE_LIMITED',
            message: 'Demasiadas solicitudes; espera un momento e intenta de nuevo.',
          },
          request_id: request.headers.get('x-request-id') ?? undefined,
        },
        {
          status: 429,
          headers: {
            'Retry-After': String(outcome.retryAfterSeconds),
            'x-ratelimit-limit': String(outcome.limit),
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': String(Math.ceil(outcome.resetAtMs / 1000)),
          },
        },
      );
    }
  }
  return updateSession(request);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
};
