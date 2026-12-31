/**
 * Adaptador PAC (Proveedor Autorizado de Certificación) para facturación
 * electrónica (US10 / FR-053, T062). Interfaz común + proveedor simulado
 * determinista (dev/CI) + cliente HTTP configurable por variables de entorno.
 */
import {
  buildInvoiceXml,
  invoiceTotals,
  isValidRuc,
  mockCufe,
  type FiscalIssuer,
  type FiscalReceptor,
} from '@/modules/fiscal/fiscal';

export interface PacInvoiceInput {
  invoiceId: string;
  invoiceNumber: string;
  docType: 'invoice' | 'credit_note';
  issueDate: string;
  currency: string;
  totalCents: number;
  itbmsBps: number;
  issuer: FiscalIssuer;
  receptor: FiscalReceptor;
  description: string;
  parentNumber?: string | null;
}

export interface PacEmitResult {
  status: 'authorized' | 'rejected';
  cufe: string | null;
  xml: string;
  error: string | null;
  raw: unknown;
}

export interface PacProvider {
  readonly id: string;
  emit(input: PacInvoiceInput): Promise<PacEmitResult>;
}

export class PacNotConfiguredError extends Error {
  constructor(message = 'El PAC no está configurado (define PAC_PROVIDER/PAC_API_URL/PAC_API_KEY)') {
    super(message);
    this.name = 'PacNotConfiguredError';
  }
}

/** PAC simulado: autoriza si el emisor y el receptor son válidos; rechaza con fixtures. */
export class MockPacProvider implements PacProvider {
  readonly id = 'mock';

  async emit(input: PacInvoiceInput): Promise<PacEmitResult> {
    const amounts = invoiceTotals(input.totalCents, input.itbmsBps);
    const baseXml = buildInvoiceXml({
      invoiceNumber: input.invoiceNumber,
      docType: input.docType,
      issueDate: input.issueDate,
      currency: input.currency,
      amounts,
      issuer: input.issuer,
      receptor: input.receptor,
      description: input.description,
      parentNumber: input.parentNumber ?? null,
    });
    if (!isValidRuc(input.issuer.ruc)) {
      return {
        status: 'rejected',
        cufe: null,
        xml: baseXml,
        error: 'RUC del emisor inválido',
        raw: { provider: 'mock', code: 'RUC_INVALID' },
      };
    }
    if (input.issuer.legalName.trim().length < 2) {
      return {
        status: 'rejected',
        cufe: null,
        xml: baseXml,
        error: 'Razón social del emisor requerida',
        raw: { provider: 'mock', code: 'LEGAL_NAME_REQUIRED' },
      };
    }
    if (!input.receptor.name || input.receptor.name.trim().length < 2) {
      return {
        status: 'rejected',
        cufe: null,
        xml: baseXml,
        error: 'Nombre del receptor requerido',
        raw: { provider: 'mock', code: 'RECEPTOR_REQUIRED' },
      };
    }
    if ((input.receptor.doc ?? '').toUpperCase() === 'REJECT') {
      return {
        status: 'rejected',
        cufe: null,
        xml: baseXml,
        error: 'Documento del receptor rechazado por la DGI',
        raw: { provider: 'mock', code: 'RECEPTOR_DOC_REJECTED' },
      };
    }
    const cufe = mockCufe({
      ruc: input.issuer.ruc,
      invoiceNumber: input.invoiceNumber,
      issueDate: input.issueDate,
      totalCents: input.totalCents,
      docType: input.docType,
    });
    return {
      status: 'authorized',
      cufe,
      xml: buildInvoiceXml({
        invoiceNumber: input.invoiceNumber,
        docType: input.docType,
        issueDate: input.issueDate,
        currency: input.currency,
        amounts,
        issuer: input.issuer,
        receptor: input.receptor,
        description: input.description,
        parentNumber: input.parentNumber ?? null,
        cufe,
      }),
      error: null,
      raw: { provider: 'mock', code: 'AUTHORIZED', cufe },
    };
  }
}

export interface HttpPacOptions {
  baseUrl: string;
  apiKey: string;
  fetchImpl?: typeof fetch;
}

interface HttpPacResponse {
  status?: string;
  cufe?: string | null;
  error?: string | null;
  xml?: string | null;
}

/** Cliente HTTP genérico del PAC (POST /invoices con el XML firmado). */
export class HttpPacProvider implements PacProvider {
  readonly id = 'http';
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: HttpPacOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, '');
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async emit(input: PacInvoiceInput): Promise<PacEmitResult> {
    const amounts = invoiceTotals(input.totalCents, input.itbmsBps);
    const xml = buildInvoiceXml({
      invoiceNumber: input.invoiceNumber,
      docType: input.docType,
      issueDate: input.issueDate,
      currency: input.currency,
      amounts,
      issuer: input.issuer,
      receptor: input.receptor,
      description: input.description,
      parentNumber: input.parentNumber ?? null,
    });
    const response = await this.fetchImpl(`${this.baseUrl}/invoices`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        invoice_number: input.invoiceNumber,
        doc_type: input.docType,
        ruc: input.issuer.ruc,
        total_cents: input.totalCents,
        xml,
      }),
    });
    if (!response.ok) {
      return {
        status: 'rejected',
        cufe: null,
        xml,
        error: `PAC HTTP ${response.status}`,
        raw: { provider: 'http', http_status: response.status },
      };
    }
    const body = (await response.json().catch(() => ({}))) as HttpPacResponse;
    const authorized = body.status === 'authorized' && typeof body.cufe === 'string' && body.cufe.length > 0;
    if (!authorized) {
      return {
        status: 'rejected',
        cufe: null,
        xml: body.xml ?? xml,
        error: body.error ?? (body.status === 'authorized' ? 'Respuesta del PAC sin CUFE' : 'Factura rechazada por el PAC'),
        raw: body,
      };
    }
    return {
      status: 'authorized',
      cufe: body.cufe as string,
      xml: body.xml ?? xml,
      error: null,
      raw: body,
    };
  }
}

/** Elige el PAC según entorno: `PAC_PROVIDER=http` exige URL y API key. */
export function getPacProvider(
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
): PacProvider {
  const provider = (env.PAC_PROVIDER ?? '').trim().toLowerCase();
  if (provider === 'http') {
    if (!env.PAC_API_URL || !env.PAC_API_KEY) {
      throw new PacNotConfiguredError();
    }
    return new HttpPacProvider({ baseUrl: env.PAC_API_URL, apiKey: env.PAC_API_KEY, fetchImpl });
  }
  if (provider === 'mock') return new MockPacProvider();
  if (env.NODE_ENV !== 'production' || env.ALLOW_MOCK_PAC === '1') return new MockPacProvider();
  throw new PacNotConfiguredError();
}
