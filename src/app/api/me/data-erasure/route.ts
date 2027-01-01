import { errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';

/**
 * POST /api/me/data-erasure — solicita la supresión de los datos personales
 * (Ley 81/2019). La administración la resuelve y, al aprobarla, se anonimiza
 * a la persona y se revoca su acceso.
 */
export async function POST(request: Request) {
  const auth = await requireApiContext(request, 'api.me.data_erasure');
  if (!auth.ok) return auth.response;
  const { supabase, requestId } = auth.ctx;
  const body = await readJsonBody<{ note?: string }>(request);
  if (!body.ok) return body.response;
  const note = typeof body.data.note === 'string' ? body.data.note.trim().slice(0, 400) : null;
  try {
    const { data, error } = await supabase.rpc('request_data_erasure', {
      p_note: note && note.length > 0 ? note : null,
    });
    if (error) return errorResponse(error);
    const result = data as { already_requested?: boolean } | null;
    return jsonOk({ request: data }, requestId, result?.already_requested ? 200 : 201);
  } catch (error) {
    return errorResponse(error);
  }
}
