import PDFDocument from 'pdfkit';
import { formatCents } from '@/lib/money';
import type { ReceiptData } from '@/lib/payments/receipt-data';

const LEFT = 48;
const RIGHT = 547;

const METHOD_LABELS: Record<string, string> = {
  yappy: 'Yappy',
  ach: 'ACH',
  card: 'Tarjeta',
  cash: 'Efectivo',
  transfer: 'Transferencia',
};

function dateLabel(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Panama',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

/** Genera el PDF del recibo de pago (A4, sin red). */
export function renderReceiptPdf(receipt: ReceiptData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: LEFT,
      info: { Title: `Recibo ${receipt.folio}`, Author: receipt.communityName },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', (error: Error) => reject(error));

    doc.font('Helvetica-Bold').fontSize(18).fillColor('#0f172a').text(receipt.communityName);
    doc.font('Helvetica').fontSize(10).fillColor('#475569').text('Recibo de pago');
    doc.moveDown(0.6);

    doc.font('Helvetica-Bold').fontSize(11).fillColor('#0f172a');
    doc.text(`Recibo ${receipt.folio}`, { continued: true });
    doc.font('Helvetica').fillColor('#334155');
    doc.text(`   ·   Unidad ${receipt.unitCode}   ·   ${dateLabel(receipt.paidAt)}`);
    doc.moveDown(0.8);

    doc.font('Helvetica-Bold').fontSize(10).fillColor('#0f172a').text('Detalle del pago');
    doc.font('Helvetica').fontSize(10).fillColor('#1e293b');
    doc.text(`Método: ${METHOD_LABELS[receipt.method] ?? receipt.method} (${receipt.provider})`);
    doc.text(`Monto aplicado a cargos: ${formatCents(receipt.appliedCents, receipt.currency)}`);
    doc.text(
      `Comisión del PSP: ${formatCents(receipt.feeCents, receipt.currency)} (${
        receipt.feePayer === 'resident' ? 'la paga el residente' : 'la absorbe la comunidad'
      })`,
    );
    doc.text(`Neto recibido por la comunidad: ${formatCents(receipt.netCents, receipt.currency)}`);
    doc.font('Helvetica-Bold').text(`Total pagado: ${formatCents(receipt.amountCents, receipt.currency)}`);
    doc.moveDown(1);

    doc.font('Helvetica-Bold').fontSize(11).fillColor('#0f172a').text('Aplicación del pago');
    doc.moveDown(0.3);
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#334155');
    const yHeader = doc.y;
    doc.text('Folio', LEFT, yHeader, { width: 110, lineBreak: false });
    doc.text('Concepto', LEFT + 120, yHeader, { width: 270, lineBreak: false });
    doc.text('Monto', LEFT + 400, yHeader, { width: 95, align: 'right', lineBreak: false });
    doc.moveDown(0.6);
    doc.strokeColor('#CBD5E1').lineWidth(0.6).moveTo(LEFT, doc.y).lineTo(RIGHT, doc.y).stroke();
    doc.fillColor('#1e293b').moveDown(0.4);

    if (receipt.allocations.length === 0) {
      doc.font('Helvetica-Oblique').fontSize(9).fillColor('#64748b');
      doc.text('El pago quedó como saldo a favor (sin cargos pendientes al momento del pago).');
    } else {
      for (const line of receipt.allocations) {
        const y = doc.y;
        doc.font('Helvetica').fontSize(8.5).fillColor('#1e293b');
        doc.text(line.folio, LEFT, y, { width: 110, lineBreak: false });
        doc.text(line.description, LEFT + 120, y, {
          width: 270,
          lineBreak: false,
          ellipsis: true,
        });
        doc.text(formatCents(line.amountCents, receipt.currency), LEFT + 400, y, {
          width: 95,
          align: 'right',
          lineBreak: false,
        });
        doc.y = y + 16;
        doc.strokeColor('#E2E8F0').lineWidth(0.4).moveTo(LEFT, doc.y - 4).lineTo(RIGHT, doc.y - 4).stroke();
      }
    }

    doc.moveDown(1);
    doc.font('Helvetica').fontSize(8).fillColor('#64748b');
    doc.text(
      'Recibo interno generado por Noova PH a partir del libro mayor (no constituye factura fiscal).',
      LEFT,
      800,
      { width: RIGHT - LEFT },
    );

    doc.end();
  });
}
