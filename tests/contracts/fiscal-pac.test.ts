import { describe, expect, it, vi } from 'vitest';
import {
  HttpPacProvider,
  MockPacProvider,
  PacNotConfiguredError,
  getPacProvider,
  type PacInvoiceInput,
} from '@/modules/fiscal/pac';

function invoice(overrides: Partial<PacInvoiceInput> = {}): PacInvoiceInput {
  return {
    invoiceId: 'inv-1',
    invoiceNumber: 'FE-00000001',
    docType: 'invoice',
    issueDate: '2026-12-30',
    currency: 'USD',
    totalCents: 10_700,
    itbmsBps: 700,
    issuer: { ruc: '8-123-456', legalName: 'PH Costa del Saber' },
    receptor: { name: 'Ana Propietaria', doc: null, email: 'ana@test.local' },
    description: 'Cuota ordinaria 2026-12',
    ...overrides,
  };
}

describe('PAC — MockPacProvider (fixtures de contrato)', () => {
  const pac = new MockPacProvider();

  it('autoriza una factura válida con CUFE y XML', async () => {
    const result = await pac.emit(invoice());
    expect(result.status).toBe('authorized');
    expect(result.error).toBeNull();
    expect(result.cufe).toMatch(/^FE-8-123-456-20261230-[0-9A-F]{12}$/);
    expect(result.xml).toContain(`<CUFE>${result.cufe}</CUFE>`);
    expect(result.xml).toContain('<Total>107.00</Total>');
    expect(result.raw).toMatchObject({ provider: 'mock', code: 'AUTHORIZED' });
  });

  it('rechaza RUC inválido, razón social vacía, receptor vacío y documento REJECT', async () => {
    expect(await pac.emit(invoice({ issuer: { ruc: 'ABC', legalName: 'PH X' } }))).toMatchObject({
      status: 'rejected',
      cufe: null,
      error: 'RUC del emisor inválido',
    });
    expect(await pac.emit(invoice({ issuer: { ruc: '8-123-456', legalName: ' ' } }))).toMatchObject({
      status: 'rejected',
      error: 'Razón social del emisor requerida',
    });
    expect(await pac.emit(invoice({ receptor: { name: null, doc: null } }))).toMatchObject({
      status: 'rejected',
      error: 'Nombre del receptor requerido',
    });
    const rejected = await pac.emit(invoice({ receptor: { name: 'Ana', doc: 'REJECT' } }));
    expect(rejected).toMatchObject({
      status: 'rejected',
      error: 'Documento del receptor rechazado por la DGI',
    });
    expect(rejected.xml).toContain('<?xml');
  });

  it('emite nota de crédito autorizada con referencia a la factura', async () => {
    const result = await pac.emit(
      invoice({ docType: 'credit_note', parentNumber: 'FE-00000001', totalCents: 5_000 }),
    );
    expect(result.status).toBe('authorized');
    expect(result.xml).toContain('<TipoDocumento>NC</TipoDocumento>');
    expect(result.xml).toContain('<DocumentoReferencia>FE-00000001</DocumentoReferencia>');
    expect(result.cufe).toMatch(/^FE-8-123-456-20261230-/);
  });
});

describe('PAC — HttpPacProvider (cliente HTTP con fetch inyectado)', () => {
  function providerWith(response: { ok: boolean; status?: number; json?: unknown }) {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: response.ok,
      status: response.status ?? 200,
      json: async () => response.json ?? {},
    });
    return {
      fetchImpl,
      pac: new HttpPacProvider({
        baseUrl: 'https://pac.test/v1/',
        apiKey: 'pac-key',
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    };
  }

  it('envía el XML firmado y mapea la autorización', async () => {
    const { pac, fetchImpl } = providerWith({
      ok: true,
      json: { status: 'authorized', cufe: 'FE-REAL-CUFE-123', xml: '<rFE autorizado/>' },
    });
    const result = await pac.emit(invoice());
    expect(result).toMatchObject({ status: 'authorized', cufe: 'FE-REAL-CUFE-123', error: null });
    expect(result.xml).toBe('<rFE autorizado/>');
    expect(pac.id).toBe('http');
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://pac.test/v1/invoices');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer pac-key');
    const sent = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(sent).toMatchObject({
      invoice_number: 'FE-00000001',
      doc_type: 'invoice',
      ruc: '8-123-456',
      total_cents: 10_700,
    });
    expect(String(sent.xml)).toContain('<Total>107.00</Total>');
  });

  it('mapea rechazo del PAC, autorización sin CUFE y errores HTTP', async () => {
    const rejected = providerWith({
      ok: true,
      json: { status: 'rejected', error: 'RUC suspendido en DGI' },
    });
    expect(await rejected.pac.emit(invoice())).toMatchObject({
      status: 'rejected',
      cufe: null,
      error: 'RUC suspendido en DGI',
    });
    const noCufe = providerWith({ ok: true, json: { status: 'authorized' } });
    expect(await noCufe.pac.emit(invoice())).toMatchObject({
      status: 'rejected',
      error: 'Respuesta del PAC sin CUFE',
    });
    const notFound = providerWith({ ok: true, json: {} });
    expect(await notFound.pac.emit(invoice())).toMatchObject({
      status: 'rejected',
      error: 'Factura rechazada por el PAC',
    });
    const httpError = providerWith({ ok: false, status: 502 });
    expect(await httpError.pac.emit(invoice())).toMatchObject({
      status: 'rejected',
      error: 'PAC HTTP 502',
    });
  });

  it('getPacProvider elige según entorno y falla claro si falta configuración', () => {
    expect(getPacProvider({})).toBeInstanceOf(MockPacProvider);
    expect(getPacProvider({ PAC_PROVIDER: 'mock', NODE_ENV: 'production' })).toBeInstanceOf(
      MockPacProvider,
    );
    expect(getPacProvider({ NODE_ENV: 'production', ALLOW_MOCK_PAC: '1' })).toBeInstanceOf(
      MockPacProvider,
    );
    expect(() => getPacProvider({ NODE_ENV: 'production' })).toThrow(PacNotConfiguredError);
    expect(() => getPacProvider({ PAC_PROVIDER: 'http' })).toThrow(PacNotConfiguredError);
    const http = getPacProvider({
      PAC_PROVIDER: 'http',
      PAC_API_URL: 'https://pac.test/v1',
      PAC_API_KEY: 'k',
    });
    expect(http).toBeInstanceOf(HttpPacProvider);
  });
});
