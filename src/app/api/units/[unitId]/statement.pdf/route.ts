import { apiError, errorResponse, requireApiContext } from '@/lib/api/http';
import { loadUnitStatement } from '@/lib/api/statement-data';
import { renderStatementPdf } from '@/lib/pdf/statement-pdf';
import { todayInPanama } from '@/modules/billing/late-fees';
import { validateStatementRange } from '@/modules/billing/statement';

export const runtime = 'nodejs';

type RouteParams = { params: Promise<{ unitId: string }> };

/** GET /api/units/:unitId/statement.pdf?from=&to= — estado de cuenta en PDF. */
export async function GET(request: Request, { params }: RouteParams) {
  const { unitId } = await params;
  const auth = await requireApiContext(request, 'api.units.statement.pdf');
  if (!auth.ok) return auth.response;
  const { supabase, requestId } = auth.ctx;

  const searchParams = new URL(request.url).searchParams;
  const today = todayInPanama();
  const from = searchParams.get('from') ?? `${today.slice(0, 4)}-01-01`;
  const to = searchParams.get('to') ?? today;

  try {
    validateStatementRange(from, to);
    const statement = await loadUnitStatement(supabase, unitId, from, to);
    if (!statement) return apiError(404, 'NOT_FOUND', 'Unidad no encontrada');

    const pdf = await renderStatementPdf(statement);
    return new Response(new Uint8Array(pdf), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="estado-cuenta-${statement.unitCode}.pdf"`,
        'x-request-id': requestId,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
