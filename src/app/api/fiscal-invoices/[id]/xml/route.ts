import { apiError, errorResponse, requireApiContext } from '@/lib/api/http';

type RouteParams = { params: Promise<{ id: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** GET /api/fiscal-invoices/:id/xml — XML del documento electrónico (FR-054). */
export async function GET(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.fiscal.xml');
  if (!auth.ok) return auth.response;
  const { supabase } = auth.ctx;
  if (!UUID_RE.test(id)) return apiError(404, 'NOT_FOUND', 'Factura no encontrada');

  const lookup = await supabase
    .from('fiscal_invoices')
    .select('id, invoice_number, xml')
    .eq('id', id)
    .maybeSingle();
  if (lookup.error) return errorResponse(lookup.error);
  const invoice = lookup.data as { invoice_number: string; xml: string | null } | null;
  if (!invoice) return apiError(404, 'NOT_FOUND', 'Factura no encontrada');
  if (!invoice.xml) return apiError(404, 'NOT_FOUND', 'El XML aún no está disponible');
  return new Response(invoice.xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Content-Disposition': `attachment; filename="${invoice.invoice_number}.xml"`,
      'Cache-Control': 'no-store',
    },
  });
}
