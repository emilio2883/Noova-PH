import { apiError, errorResponse } from '@/lib/api/http';
import { createSupabaseServerClient } from '@/lib/supabase/server';

type RouteParams = { params: Promise<{ token: string }> };

/** GET /api/invitations/:token — vista previa pública (datos enmascarados, sin sesión). */
export async function GET(request: Request, { params }: RouteParams) {
  const { token } = await params;
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return apiError(503, 'UNAVAILABLE', 'Supabase no está configurado en este entorno');
  }

  const { data, error } = await supabase.rpc('get_invitation_by_token', { p_token: token });
  if (error) return errorResponse(error);
  if (!data) return apiError(404, 'NOT_FOUND', 'Invitación no encontrada');

  return Response.json({ invitation: data }, { headers: { 'x-request-id': request.headers.get('x-request-id') ?? '' } });
}
