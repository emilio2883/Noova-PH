import { errorResponse, requireApiContext } from '@/lib/api/http';

/**
 * GET /api/me/data-export — derecho de acceso (Ley 81/2019): descarga en JSON
 * de los datos personales del usuario autenticado (FR-003/FR-005).
 */
export async function GET(request: Request) {
  const auth = await requireApiContext(request, 'api.me.data_export');
  if (!auth.ok) return auth.response;
  const { supabase, requestId } = auth.ctx;
  try {
    const { data, error } = await supabase.rpc('export_my_data');
    if (error) return errorResponse(error);
    return new Response(JSON.stringify(data ?? {}, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="mis-datos-noova-ph.json"',
        'Cache-Control': 'no-store',
        'x-request-id': requestId,
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
