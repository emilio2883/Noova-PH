import PDFDocument from 'pdfkit';
import { formatCents } from '@/lib/money';

export interface InvoicePdfInput {
  invoiceNumber: string;
  docType: 'invoice' | 'credit_note';
  status: string;
  cufe: string | null;
  issueDate: string;
  authorizedAt: string | null;
  paidAt: string | null;
  currency: string;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  issuer: { ruc: string; legalName: string };
  receptorName: string | null;
  receptorDoc: string | null;
  receptorEmail: string | null;
  description: string;
  reason?: string | null;
  parentNumber?: string | null;
}

const STATUS_LABELS: Record<string, string> = {
  draft: 'Borrador',
  sent: 'Enviada al PAC',
  authorized: 'Autorizada (uso permitido)',
  rejected: 'Rechazada',
  cancelled: 'Anulada',
};

/** Representación impresa de la factura/nota de crédito electrónica (PDFKit). */
export function renderInvoicePdf(input: InvoicePdfInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const title = input.docType === 'credit_note' ? 'NOTA DE CRÉDITO ELECTRÓNICA' : 'FACTURA ELECTRÓNICA';
    doc.font('Helvetica-Bold').fontSize(15).fillColor('#0f172a').text(title);
    doc.moveDown(0.3);
    doc.font('Helvetica').fontSize(10).fillColor('#334155');
    doc.text(`Número: ${input.invoiceNumber}`);
    if (input.parentNumber) doc.text(`Referencia: ${input.parentNumber}`);
    doc.text(`Fecha de emisión: ${input.issueDate}`);
    doc.text(`Estado: ${STATUS_LABELS[input.status] ?? input.status}`);
    if (input.cufe) doc.text(`CUFE: ${input.cufe}`, { width: 499 });
    if (input.authorizedAt) doc.text(`Autorizada: ${input.authorizedAt.slice(0, 19).replace('T', ' ')} UTC`);
    if (input.paidAt) doc.text(`Pagada: ${input.paidAt.slice(0, 19).replace('T', ' ')} UTC`);
    doc.moveDown(0.8);

    doc.font('Helvetica-Bold').fontSize(11).fillColor('#0f172a').text('Emisor');
    doc.font('Helvetica').fontSize(10).fillColor('#1e293b');
    doc.text(input.issuer.legalName);
    doc.text(`RUC: ${input.issuer.ruc}`);
    doc.moveDown(0.6);

    doc.font('Helvetica-Bold').fontSize(11).fillColor('#0f172a').text('Receptor');
    doc.font('Helvetica').fontSize(10).fillColor('#1e293b');
    doc.text(input.receptorName ?? 'Consumidor final');
    doc.text(`Documento: ${input.receptorDoc ?? 'CF'}`);
    if (input.receptorEmail) doc.text(`Correo: ${input.receptorEmail}`);
    doc.moveDown(0.8);

    doc.font('Helvetica-Bold').fontSize(11).fillColor('#0f172a').text('Detalle');
    doc.font('Helvetica').fontSize(10).fillColor('#1e293b');
    doc.text(input.description, { width: 499 });
    if (input.reason) doc.text(`Motivo: ${input.reason}`, { width: 499 });
    doc.moveDown(0.8);

    const rows: Array<[string, number]> = [
      ['Subtotal', input.subtotalCents],
      ['ITBMS', input.taxCents],
      ['Total', input.totalCents],
    ];
    for (const [label, cents] of rows) {
      doc
        .font(label === 'Total' ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(10)
        .fillColor('#0f172a')
        .text(`${label}: ${formatCents(cents, input.currency === 'PAB' ? 'PAB' : 'USD')}`, {
          width: 499,
          align: 'right',
        });
    }
    doc.moveDown(1.2);
    doc
      .font('Helvetica-Oblique')
      .fontSize(8)
      .fillColor('#64748b')
      .text(
        'Representación impresa del documento electrónico (SFEP). El documento autorizado por el PAC prevalece sobre esta copia.',
        { width: 499 },
      );
    doc.end();
  });
}
