import PDFDocument from 'pdfkit';

export interface ConvocationPdfInput {
  communityName: string;
  text: string;
}

/** PDF de la convocatoria a asamblea (Ley 284 de 2022). */
export function renderConvocationPdf(input: ConvocationPdfInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 56 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.font('Helvetica-Bold').fontSize(14).fillColor('#071c2c').text(input.communityName);
    doc.moveDown(0.6);
    doc.font('Helvetica').fontSize(10.5).fillColor('#1e293b').text(input.text, { width: 483, align: 'left' });
    doc.moveDown(1.2);
    doc
      .font('Helvetica-Oblique')
      .fontSize(8)
      .fillColor('#64748b')
      .text(
        'Documento generado por Noova PH. La convocatoria debe notificarse conforme a la Ley 284 de 2022 y al reglamento de copropiedad.',
        { width: 483 },
      );
    doc.end();
  });
}
