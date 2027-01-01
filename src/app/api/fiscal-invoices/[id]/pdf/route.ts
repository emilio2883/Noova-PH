import { apiError, errorResponse, requireApiContext } from '@/lib/api/http';
import { renderInvoicePdf } from '@/lib/pdf/invoice-pdf';
import { createServiceClient } from '@/lib/payments/supabase-admin';

type RouteParams = { params: Promise<{ id: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface InvoiceRow {
  id: string;
  community_id: string;
  charge_id: string | null;
  doc_type: 'invoice' | 'credit_note';
  parent_invoice_id: string | null;
  invoice_number: string;
  status: string;
  cufe: string | null;
  receptor_name: string | null;
  receptor_doc: string | null;
  receptor_email: string | null;
  subtotal_cents: number | string;
  tax_cents: number | string;
  total_cents: number | string;
  currency: string;
  issued_at: string;
  authorized_at: string | null;
  paid_at: string | null;
  reason: string | null;
}

/** GET /api/fiscal-invoices/:id/pdf — representación impresa de la factura (FR-054). */
export async function GET(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.fiscal.pdf');
  if (!auth.ok) return auth.response;
  const { supabase } = auth.ctx;
  if (!UUID_RE.test(id)) return apiError(404, 'NOT_FOUND', 'Factura no encontrada');

  // La RLS decide el acceso: staff/junta o unidades del residente.
  const lookup = await supabase.from('fiscal_invoices').select('*').eq('id', id).maybeSingle();
  if (lookup.error) return errorResponse(lookup.error);
  const invoice = lookup.data as unknown as InvoiceRow | null;
  if (!invoice) return apiError(404, 'NOT_FOUND', 'Factura no encontrada');

  const service = createServiceClient();
  if (!service) return apiError(503, 'UNAVAILABLE', 'Falta configurar SUPABASE_SERVICE_ROLE_KEY');
  try {
    const [settingsResult, parentResult, chargeResult] = await Promise.all([
      service
        .from('fiscal_settings')
        .select('ruc, legal_name')
        .eq('community_id', invoice.community_id)
        .maybeSingle(),
      invoice.parent_invoice_id
        ? service
            .from('fiscal_invoices')
            .select('invoice_number')
            .eq('id', invoice.parent_invoice_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      invoice.charge_id
        ? service
            .from('charges')
            .select('description, folio')
            .eq('id', invoice.charge_id)
            .eq('community_id', invoice.community_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    const settings = (settingsResult.data ?? { ruc: '', legal_name: '' }) as {
      ruc: string;
      legal_name: string;
    };
    const parent = parentResult.data as { invoice_number: string } | null;
    const charge = chargeResult.data as { description: string; folio: string } | null;
    const description =
      invoice.doc_type === 'credit_note'
        ? `Nota de crédito de ${parent?.invoice_number ?? 'factura'}`
        : `${charge?.description ?? 'Cargo'} (${charge?.folio ?? invoice.invoice_number})`;

    const pdf = await renderInvoicePdf({
      invoiceNumber: invoice.invoice_number,
      docType: invoice.doc_type,
      status: invoice.status,
      cufe: invoice.cufe,
      issueDate: invoice.issued_at.slice(0, 10),
      authorizedAt: invoice.authorized_at,
      paidAt: invoice.paid_at,
      currency: invoice.currency,
      subtotalCents: Number(invoice.subtotal_cents),
      taxCents: Number(invoice.tax_cents),
      totalCents: Number(invoice.total_cents),
      issuer: { ruc: settings.ruc, legalName: settings.legal_name },
      receptorName: invoice.receptor_name,
      receptorDoc: invoice.receptor_doc,
      receptorEmail: invoice.receptor_email,
      description,
      reason: invoice.reason,
      parentNumber: parent?.invoice_number ?? null,
    });
    return new Response(new Uint8Array(pdf), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${invoice.invoice_number}.pdf"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
