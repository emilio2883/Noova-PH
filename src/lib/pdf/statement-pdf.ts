import PDFDocument from 'pdfkit';
import { formatCents } from '@/lib/money';
import type { UnitStatement } from '@/modules/billing/statement';

const LEFT = 48;
const RIGHT = 547;
const COLS = {
  date: LEFT,
  description: LEFT + 62,
  reference: LEFT + 250,
  amount: LEFT + 332,
  balance: LEFT + 418,
};
const CONTENT_WIDTH = {
  date: 58,
  description: 182,
  reference: 76,
  amount: 80,
  balance: 80,
};

function drawTableHeader(doc: PDFKit.PDFDocument): void {
  doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#334155');
  const y = doc.y;
  doc.text('Fecha', COLS.date, y, { width: CONTENT_WIDTH.date, lineBreak: false });
  doc.text('Descripción', COLS.description, y, { width: CONTENT_WIDTH.description, lineBreak: false });
  doc.text('Referencia', COLS.reference, y, { width: CONTENT_WIDTH.reference, lineBreak: false });
  doc.text('Monto', COLS.amount, y, { width: CONTENT_WIDTH.amount, align: 'right', lineBreak: false });
  doc.text('Saldo', COLS.balance, y, { width: CONTENT_WIDTH.balance, align: 'right', lineBreak: false });
  doc.moveDown(0.6);
  doc.strokeColor('#CBD5E1').lineWidth(0.6).moveTo(LEFT, doc.y).lineTo(RIGHT, doc.y).stroke();
  doc.fillColor('#000').moveDown(0.4);
}

function ensureSpace(doc: PDFKit.PDFDocument, needed: number): void {
  if (doc.y + needed > 760) {
    doc.addPage();
    drawTableHeader(doc);
  }
}

/** Genera el PDF del estado de cuenta (A4, sin dependencias de red). */
export function renderStatementPdf(statement: UnitStatement): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: LEFT,
      info: {
        Title: `Estado de cuenta ${statement.unitCode}`,
        Author: statement.communityName,
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', (error: Error) => reject(error));

    doc.font('Helvetica-Bold').fontSize(18).fillColor('#0f172a').text(statement.communityName);
    doc.font('Helvetica').fontSize(10).fillColor('#475569').text('Estado de cuenta de unidad');
    doc.moveDown(0.6);

    doc.font('Helvetica-Bold').fontSize(11).fillColor('#0f172a');
    doc.text(`Unidad ${statement.unitCode}`, { continued: true });
    doc.font('Helvetica').fillColor('#334155');
    doc.text(`   ·   Período ${statement.from} al ${statement.to}`);
    doc.moveDown(0.8);

    doc.font('Helvetica-Bold').fontSize(10).fillColor('#0f172a').text('Resumen');
    doc.font('Helvetica').fontSize(10).fillColor('#1e293b');
    doc.text(`Saldo inicial: ${formatCents(statement.openingBalanceCents, statement.currency)}`);
    doc.text(`Cargos del período: ${formatCents(statement.totalChargesCents, statement.currency)}`);
    doc.text(`Pagos y créditos: ${formatCents(statement.totalCreditsCents, statement.currency)}`);
    doc.font('Helvetica-Bold').text(`Saldo final: ${formatCents(statement.closingBalanceCents, statement.currency)}`);
    doc.moveDown(1);

    doc.font('Helvetica-Bold').fontSize(11).fillColor('#0f172a').text('Movimientos');
    doc.moveDown(0.3);
    drawTableHeader(doc);

    if (statement.lines.length === 0) {
      doc.font('Helvetica-Oblique').fontSize(9).fillColor('#64748b');
      doc.text('Sin movimientos en el período seleccionado.');
    } else {
      for (const line of statement.lines) {
        ensureSpace(doc, 20);
        const y = doc.y;
        doc.font('Helvetica').fontSize(8.5).fillColor('#1e293b');
        doc.text(line.date, COLS.date, y, { width: CONTENT_WIDTH.date, lineBreak: false });
        doc.text(line.description, COLS.description, y, {
          width: CONTENT_WIDTH.description,
          lineBreak: false,
          ellipsis: true,
        });
        doc.text(line.reference ?? '—', COLS.reference, y, {
          width: CONTENT_WIDTH.reference,
          lineBreak: false,
          ellipsis: true,
        });
        doc.text(formatCents(line.amountCents, statement.currency), COLS.amount, y, {
          width: CONTENT_WIDTH.amount,
          align: 'right',
          lineBreak: false,
        });
        doc.text(formatCents(line.balanceCents, statement.currency), COLS.balance, y, {
          width: CONTENT_WIDTH.balance,
          align: 'right',
          lineBreak: false,
        });
        doc.y = y + 16;
        doc.strokeColor('#E2E8F0').lineWidth(0.4).moveTo(LEFT, doc.y - 4).lineTo(RIGHT, doc.y - 4).stroke();
      }
    }

    ensureSpace(doc, 40);
    doc.moveDown(1);
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#0f172a');
    doc.text(`Saldo final: ${formatCents(statement.closingBalanceCents, statement.currency)}`, LEFT, doc.y, {
      width: RIGHT - LEFT,
      align: 'right',
    });
    doc.font('Helvetica').fontSize(8).fillColor('#64748b');
    doc.text(
      'Documento generado por Noova PH a partir del libro mayor (uso interno, no fiscal).',
      LEFT,
      800,
      { width: RIGHT - LEFT },
    );

    doc.end();
  });
}
