import { apiError, errorResponse, jsonOk, requireApiContext } from '@/lib/api/http';
import { loadReceipt } from '@/lib/payments/receipt-data';
import { renderReceiptPdf } from '@/lib/pdf/receipt-pdf';

export const runtime = 'nodejs';

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/receipts/:id y GET /api/receipts/:id.pdf — recibo interno.
 * El segmento `[id]` admite el sufijo `.pdf` para cumplir el contrato HTTP.
 */
export async function GET(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const wantsPdf = id.toLowerCase().endsWith('.pdf');
  const receiptId = wantsPdf ? id.slice(0, -4) : id;

  const auth = await requireApiContext(request, wantsPdf ? 'api.receipts.pdf' : 'api.receipts.get');
  if (!auth.ok) return auth.response;
  const { supabase, requestId } = auth.ctx;

  try {
    const receipt = await loadReceipt(supabase, receiptId);
    if (!receipt) return apiError(404, 'NOT_FOUND', 'Recibo no encontrado');

    if (!wantsPdf) return jsonOk(receipt, requestId);

    const pdf = await renderReceiptPdf(receipt);
    return new Response(new Uint8Array(pdf), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="recibo-${receipt.folio}.pdf"`,
        'x-request-id': requestId,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
