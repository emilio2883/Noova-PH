/**
 * Dominio de facturación electrónica (US10 / FR-053–FR-054): totales con ITBMS
 * incluido en centavos enteros, validación de RUC, XML simplificado del SFEP y
 * CUFE determinista para el PAC simulado.
 */
import { createHash } from 'node:crypto';

export interface FiscalIssuer {
  ruc: string;
  legalName: string;
}

export interface FiscalReceptor {
  name: string | null;
  doc: string | null;
  email?: string | null;
}

export interface InvoiceAmounts {
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  itbmsBps: number;
}

/** Descompone un total con ITBMS incluido (bps sobre la base). */
export function invoiceTotals(totalCents: number, itbmsBps: number): InvoiceAmounts {
  if (!Number.isSafeInteger(totalCents) || totalCents <= 0) {
    throw new RangeError('El total debe ser un entero positivo en centavos');
  }
  if (!Number.isInteger(itbmsBps) || itbmsBps < 0 || itbmsBps > 2000) {
    throw new RangeError('ITBMS inválido (0–2000 bps)');
  }
  const taxCents = itbmsBps === 0 ? 0 : Math.round((totalCents * itbmsBps) / (10_000 + itbmsBps));
  return { subtotalCents: totalCents - taxCents, taxCents, totalCents, itbmsBps };
}

export function isValidRuc(value: string): boolean {
  const trimmed = value.trim();
  if (!/^[0-9][0-9-]{4,18}[0-9]$/.test(trimmed)) return false;
  const digits = trimmed.replace(/[^0-9]/g, '');
  return digits.length >= 6;
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** CUFE determinista del PAC simulado (no es un CUFE real de la DGI). */
export function mockCufe(input: {
  ruc: string;
  invoiceNumber: string;
  issueDate: string;
  totalCents: number;
  docType: string;
}): string {
  const digest = createHash('sha256')
    .update(
      `${input.ruc}|${input.invoiceNumber}|${input.issueDate}|${input.totalCents}|${input.docType}`,
    )
    .digest('hex')
    .toUpperCase();
  return `FE-${input.ruc}-${input.issueDate.replace(/-/g, '')}-${digest.slice(0, 12)}`;
}

export interface InvoiceXmlInput {
  invoiceNumber: string;
  docType: 'invoice' | 'credit_note';
  issueDate: string;
  currency: string;
  amounts: InvoiceAmounts;
  issuer: FiscalIssuer;
  receptor: FiscalReceptor;
  description: string;
  cufe?: string | null;
  parentNumber?: string | null;
}

/**
 * XML simplificado con la estructura del documento electrónico del SFEP
 * (rFE): emisor, receptor, ítem, totales y CUFE. La versión certificable se
 * genera contra el esquema oficial del PAC configurado.
 */
export function buildInvoiceXml(input: InvoiceXmlInput): string {
  const { amounts } = input;
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<rFE xmlns="https://dgi.gob.pa/sfep/rfe/v1" Id="${escapeXml(input.invoiceNumber)}">`,
    '  <DocumentoElectronico>',
    `    <TipoDocumento>${input.docType === 'credit_note' ? 'NC' : 'FE'}</TipoDocumento>`,
    `    <NumeroDocumento>${escapeXml(input.invoiceNumber)}</NumeroDocumento>`,
    `    <FechaEmision>${escapeXml(input.issueDate)}</FechaEmision>`,
    `    <Moneda>${escapeXml(input.currency)}</Moneda>`,
    '    <Emisor>',
    `      <RUC>${escapeXml(input.issuer.ruc)}</RUC>`,
    `      <RazonSocial>${escapeXml(input.issuer.legalName)}</RazonSocial>`,
    '    </Emisor>',
    '    <Receptor>',
    `      <Nombre>${escapeXml(input.receptor.name ?? 'Consumidor final')}</Nombre>`,
    `      <Documento>${escapeXml(input.receptor.doc ?? 'CF')}</Documento>`,
    ...(input.receptor.email
      ? [`      <CorreoElectronico>${escapeXml(input.receptor.email)}</CorreoElectronico>`]
      : []),
    '    </Receptor>',
    '    <Item>',
    `      <Descripcion>${escapeXml(input.description)}</Descripcion>`,
    `      <Cantidad>1</Cantidad>`,
    `      <PrecioUnitario>${(amounts.subtotalCents / 100).toFixed(2)}</PrecioUnitario>`,
    `      <SubTotal>${(amounts.subtotalCents / 100).toFixed(2)}</SubTotal>`,
    '    </Item>',
    '    <Totales>',
    `      <SubTotal>${(amounts.subtotalCents / 100).toFixed(2)}</SubTotal>`,
    `      <ITBMS>${(amounts.taxCents / 100).toFixed(2)}</ITBMS>`,
    `      <Total>${(amounts.totalCents / 100).toFixed(2)}</Total>`,
    '    </Totales>',
    ...(input.parentNumber
      ? [`    <DocumentoReferencia>${escapeXml(input.parentNumber)}</DocumentoReferencia>`]
      : []),
    ...(input.cufe ? [`    <CUFE>${escapeXml(input.cufe)}</CUFE>`] : []),
    '  </DocumentoElectronico>',
    '</rFE>',
  ];
  return lines.join('\n');
}
