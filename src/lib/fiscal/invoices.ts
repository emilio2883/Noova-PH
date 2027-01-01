import type { SupabaseClient } from '@supabase/supabase-js';
import { writeAgentAudit } from '@/lib/agents/audit';
import { DomainValidationError } from '@/lib/errors';
import { todayInPanama } from '@/modules/billing/late-fees';
import { invoiceTotals, isValidRuc } from '@/modules/fiscal/fiscal';
import { PacNotConfiguredError, getPacProvider, type PacProvider } from '@/modules/fiscal/pac';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface FiscalSettingsRow {
  community_id: string;
  ruc: string;
  legal_name: string;
  itbms_bps: number | string;
  enabled: boolean;
  pac_provider: string;
}

export interface FiscalInvoiceRow {
  id: string;
  community_id: string;
  unit_id: string | null;
  charge_id: string | null;
  doc_type: 'invoice' | 'credit_note';
  parent_invoice_id: string | null;
  invoice_number: string;
  status: 'draft' | 'sent' | 'authorized' | 'rejected' | 'cancelled';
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
  pac_provider: string;
  pac_response: unknown;
  xml: string | null;
  error_message: string | null;
  reason: string | null;
  created_at: string;
}

export async function loadFiscalSettings(
  service: SupabaseClient,
  communityId: string,
): Promise<FiscalSettingsRow | null> {
  const { data, error } = await service
    .from('fiscal_settings')
    .select('community_id, ruc, legal_name, itbms_bps, enabled, pac_provider')
    .eq('community_id', communityId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as unknown as FiscalSettingsRow | null) ?? null;
}

export interface IssueInvoiceInput {
  communityId: string;
  chargeId: string;
  actorPersonId: string | null;
  requestId?: string | null;
  pac?: PacProvider;
}

export interface IssueInvoiceResult {
  invoice: FiscalInvoiceRow;
  alreadyExisted: boolean;
}

function resolvePac(provided?: PacProvider): PacProvider | null {
  if (provided) return provided;
  try {
    return getPacProvider();
  } catch (error) {
    if (error instanceof PacNotConfiguredError) return null;
    throw error;
  }
}

/**
 * Emite la factura electrónica de un cargo (US10 / FR-053–FR-054): exige
 * configuración fiscal activa (RUC + razón social), crea el borrador, lo envía
 * al PAC y guarda CUFE/XML/estado. Idempotente por cargo (índice único).
 */
export async function issueInvoiceForCharge(
  service: SupabaseClient,
  input: IssueInvoiceInput,
): Promise<IssueInvoiceResult> {
  if (!UUID_RE.test(input.chargeId)) {
    throw new DomainValidationError('charge_id', 'Cargo inválido');
  }
  const settings = await loadFiscalSettings(service, input.communityId);
  if (!settings || !settings.enabled) {
    throw new DomainValidationError(
      'fiscal',
      'Activa la facturación electrónica y configura el RUC antes de emitir facturas.',
    );
  }
  if (!isValidRuc(settings.ruc)) {
    throw new DomainValidationError('ruc', 'El RUC configurado no es válido.');
  }
  if (settings.legal_name.trim().length < 2) {
    throw new DomainValidationError('legal_name', 'La razón social es obligatoria.');
  }

  const chargeResult = await service
    .from('charges')
    .select('id, community_id, unit_id, folio, kind, description, amount_cents, status')
    .eq('id', input.chargeId)
    .eq('community_id', input.communityId)
    .maybeSingle();
  if (chargeResult.error) throw new Error(chargeResult.error.message);
  const charge = chargeResult.data as {
    id: string;
    community_id: string;
    unit_id: string;
    folio: string;
    kind: string;
    description: string;
    amount_cents: number | string;
    status: string;
  } | null;
  if (!charge) throw new DomainValidationError('charge_id', 'Cargo no encontrado en la comunidad.');
  if (charge.status === 'void') {
    throw new DomainValidationError('charge_id', 'No se puede facturar un cargo anulado.');
  }

  const existing = await service
    .from('fiscal_invoices')
    .select('*')
    .eq('community_id', input.communityId)
    .eq('charge_id', charge.id)
    .eq('doc_type', 'invoice')
    .maybeSingle();
  let retryDraft: FiscalInvoiceRow | null = null;
  if (existing.data) {
    const previous = existing.data as unknown as FiscalInvoiceRow;
    if (previous.status !== 'rejected') {
      return { invoice: previous, alreadyExisted: true };
    }
    // Reintento tras rechazo del PAC: se reutiliza la misma fila (no se duplica el cargo).
    retryDraft = previous;
  }

  const [relationResult, communityResult] = await Promise.all([
    service
      .from('unit_relations')
      .select('people(full_name, email)')
      .eq('community_id', input.communityId)
      .eq('unit_id', charge.unit_id)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle(),
    service.from('communities').select('currency').eq('id', input.communityId).maybeSingle(),
  ]);
  const person = (relationResult.data as { people?: { full_name?: string; email?: string | null } } | null)
    ?.people;
  const receptorName = person?.full_name ?? `Propietario unidad ${charge.folio}`;
  const receptorEmail = person?.email ?? null;
  const currency = (communityResult.data as { currency?: string } | null)?.currency === 'PAB' ? 'PAB' : 'USD';
  const itbmsBps = Number(settings.itbms_bps ?? 0);
  const totalCents = Number(charge.amount_cents);
  const amounts = invoiceTotals(totalCents, itbmsBps);

  const issueDate = todayInPanama();
  let invoiceNumber: string;
  let draft: FiscalInvoiceRow;
  if (retryDraft) {
    invoiceNumber = retryDraft.invoice_number;
    const reset = await service
      .from('fiscal_invoices')
      .update({
        status: 'draft',
        cufe: null,
        authorized_at: null,
        paid_at: null,
        xml: null,
        error_message: null,
        pac_response: null,
        pac_provider: 'pending',
        issued_at: new Date().toISOString(),
        receptor_name: receptorName,
        receptor_doc: null,
        receptor_email: receptorEmail,
        subtotal_cents: amounts.subtotalCents,
        tax_cents: amounts.taxCents,
        total_cents: amounts.totalCents,
        currency,
      })
      .eq('id', retryDraft.id)
      .select('*')
      .single();
    if (reset.error) throw new Error(reset.error.message);
    draft = reset.data as unknown as FiscalInvoiceRow;
  } else {
    const numberResult = await service.rpc('next_fiscal_number');
    if (numberResult.error) throw new Error(numberResult.error.message);
    invoiceNumber = numberResult.data as string;
    const inserted = await service
      .from('fiscal_invoices')
      .insert({
        community_id: input.communityId,
        unit_id: charge.unit_id,
        charge_id: charge.id,
        doc_type: 'invoice',
        invoice_number: invoiceNumber,
        status: 'draft',
        receptor_name: receptorName,
        receptor_doc: null,
        receptor_email: receptorEmail,
        subtotal_cents: amounts.subtotalCents,
        tax_cents: amounts.taxCents,
        total_cents: amounts.totalCents,
        currency,
        pac_provider: 'pending',
        created_by_person_id: input.actorPersonId,
      })
      .select('*')
      .single();
    if (inserted.error) throw new Error(inserted.error.message);
    draft = inserted.data as unknown as FiscalInvoiceRow;
  }

  const pac = resolvePac(input.pac);
  const description = `${charge.description} (${charge.folio})`;
  let outcome: {
    status: 'authorized' | 'rejected';
    cufe: string | null;
    xml: string | null;
    error: string | null;
    raw: unknown;
    providerId: string;
  };
  if (!pac) {
    outcome = {
      status: 'rejected',
      cufe: null,
      xml: null,
      error: 'PAC no configurado (define PAC_PROVIDER/PAC_API_URL/PAC_API_KEY)',
      raw: { error: 'pac_not_configured' },
      providerId: 'none',
    };
  } else {
    try {
      const result = await pac.emit({
        invoiceId: draft.id,
        invoiceNumber,
        docType: 'invoice',
        issueDate,
        currency,
        totalCents: amounts.totalCents,
        itbmsBps,
        issuer: { ruc: settings.ruc, legalName: settings.legal_name },
        receptor: { name: receptorName, doc: null, email: receptorEmail },
        description,
      });
      outcome = {
        status: result.status,
        cufe: result.cufe,
        xml: result.xml,
        error: result.error,
        raw: result.raw,
        providerId: pac.id,
      };
    } catch (error) {
      outcome = {
        status: 'rejected',
        cufe: null,
        xml: null,
        error: error instanceof Error ? error.message.slice(0, 300) : 'Error al enviar al PAC',
        raw: { error: 'exception' },
        providerId: pac.id,
      };
    }
  }

  const updated = await service
    .from('fiscal_invoices')
    .update({
      status: outcome.status,
      cufe: outcome.cufe,
      authorized_at: outcome.status === 'authorized' ? new Date().toISOString() : null,
      // Si el cargo ya estaba saldado al emitir, la factura nace pagada.
      paid_at:
        outcome.status === 'authorized' && charge.status === 'paid' ? new Date().toISOString() : null,
      xml: outcome.xml,
      pac_response: outcome.raw,
      error_message: outcome.error,
      pac_provider: outcome.providerId,
    })
    .eq('id', draft.id)
    .select('*')
    .single();
  if (updated.error) throw new Error(updated.error.message);

  await writeAgentAudit(service, {
    communityId: input.communityId,
    actorType: 'user',
    actorId: input.actorPersonId ?? 'system',
    action: outcome.status === 'authorized' ? 'fiscal.invoice_authorized' : 'fiscal.invoice_rejected',
    entityType: 'fiscal_invoice',
    entityId: draft.id,
    after: { status: outcome.status, cufe: outcome.cufe },
    metadata: {
      invoice_number: invoiceNumber,
      charge_id: charge.id,
      total_cents: amounts.totalCents,
      error: outcome.error,
    },
    requestId: input.requestId,
  });

  // Si el cargo ya estaba saldado al emitir, la factura nace pagada: se audita igual
  // que el barrido de pagos (fiscal.invoice_paid).
  if (outcome.status === 'authorized' && charge.status === 'paid') {
    await writeAgentAudit(service, {
      communityId: input.communityId,
      actorType: 'user',
      actorId: input.actorPersonId ?? 'system',
      action: 'fiscal.invoice_paid',
      entityType: 'fiscal_invoice',
      entityId: draft.id,
      after: { paid_at: updated.data.paid_at },
      metadata: { invoice_number: invoiceNumber, charge_id: charge.id },
      requestId: input.requestId,
    });
  }

  return { invoice: updated.data as unknown as FiscalInvoiceRow, alreadyExisted: false };
}

export interface IssueCreditNoteInput {
  communityId: string;
  invoiceId: string;
  reason: string;
  actorPersonId: string | null;
  requestId?: string | null;
  pac?: PacProvider;
}

/** Emite una nota de crédito asociada a una factura autorizada. */
export async function issueCreditNote(
  service: SupabaseClient,
  input: IssueCreditNoteInput,
): Promise<IssueInvoiceResult> {
  if (!UUID_RE.test(input.invoiceId)) {
    throw new DomainValidationError('invoice_id', 'Factura inválida');
  }
  const reason = input.reason.trim();
  if (reason.length < 3) throw new DomainValidationError('reason', 'El motivo es obligatorio');

  const parentResult = await service
    .from('fiscal_invoices')
    .select('*')
    .eq('id', input.invoiceId)
    .eq('community_id', input.communityId)
    .maybeSingle();
  if (parentResult.error) throw new Error(parentResult.error.message);
  const parent = parentResult.data as unknown as FiscalInvoiceRow | null;
  if (!parent) throw new DomainValidationError('invoice_id', 'Factura no encontrada');
  if (parent.doc_type !== 'invoice' || parent.status !== 'authorized' || !parent.cufe) {
    throw new DomainValidationError('invoice_id', 'Solo se puede emitir nota de crédito de una factura autorizada');
  }

  const existing = await service
    .from('fiscal_invoices')
    .select('*')
    .eq('community_id', input.communityId)
    .eq('parent_invoice_id', parent.id)
    .eq('doc_type', 'credit_note')
    .maybeSingle();
  if (existing.data) {
    return { invoice: existing.data as unknown as FiscalInvoiceRow, alreadyExisted: true };
  }

  const settings = await loadFiscalSettings(service, input.communityId);
  if (!settings || !settings.enabled) {
    throw new DomainValidationError('fiscal', 'La facturación electrónica no está activa.');
  }
  const numberResult = await service.rpc('next_fiscal_number');
  if (numberResult.error) throw new Error(numberResult.error.message);
  const invoiceNumber = numberResult.data as string;
  const issueDate = todayInPanama();

  const inserted = await service
    .from('fiscal_invoices')
    .insert({
      community_id: input.communityId,
      unit_id: parent.unit_id,
      charge_id: parent.charge_id,
      doc_type: 'credit_note',
      parent_invoice_id: parent.id,
      invoice_number: invoiceNumber,
      status: 'draft',
      receptor_name: parent.receptor_name,
      receptor_doc: parent.receptor_doc,
      receptor_email: parent.receptor_email,
      subtotal_cents: Number(parent.subtotal_cents),
      tax_cents: Number(parent.tax_cents),
      total_cents: Number(parent.total_cents),
      currency: parent.currency,
      reason,
      pac_provider: 'pending',
      created_by_person_id: input.actorPersonId,
    })
    .select('*')
    .single();
  if (inserted.error) throw new Error(inserted.error.message);
  const draft = inserted.data as unknown as FiscalInvoiceRow;

  const pac = resolvePac(input.pac);
  let outcome: {
    status: 'authorized' | 'rejected';
    cufe: string | null;
    xml: string | null;
    error: string | null;
    raw: unknown;
    providerId: string;
  };
  if (!pac) {
    outcome = {
      status: 'rejected',
      cufe: null,
      xml: null,
      error: 'PAC no configurado',
      raw: { error: 'pac_not_configured' },
      providerId: 'none',
    };
  } else {
    try {
      const result = await pac.emit({
        invoiceId: draft.id,
        invoiceNumber,
        docType: 'credit_note',
        issueDate,
        currency: parent.currency,
        totalCents: Number(parent.total_cents),
        itbmsBps: 0,
        issuer: { ruc: settings.ruc, legalName: settings.legal_name },
        receptor: { name: parent.receptor_name, doc: parent.receptor_doc, email: parent.receptor_email },
        description: `Nota de crédito ${parent.invoice_number}: ${reason}`,
        parentNumber: parent.invoice_number,
      });
      outcome = {
        status: result.status,
        cufe: result.cufe,
        xml: result.xml,
        error: result.error,
        raw: result.raw,
        providerId: pac.id,
      };
    } catch (error) {
      outcome = {
        status: 'rejected',
        cufe: null,
        xml: null,
        error: error instanceof Error ? error.message.slice(0, 300) : 'Error al enviar al PAC',
        raw: { error: 'exception' },
        providerId: pac.id,
      };
    }
  }

  const updated = await service
    .from('fiscal_invoices')
    .update({
      status: outcome.status,
      cufe: outcome.cufe,
      authorized_at: outcome.status === 'authorized' ? new Date().toISOString() : null,
      xml: outcome.xml,
      pac_response: outcome.raw,
      error_message: outcome.error,
      pac_provider: outcome.providerId,
    })
    .eq('id', draft.id)
    .select('*')
    .single();
  if (updated.error) throw new Error(updated.error.message);

  await writeAgentAudit(service, {
    communityId: input.communityId,
    actorType: 'user',
    actorId: input.actorPersonId ?? 'system',
    action: outcome.status === 'authorized' ? 'fiscal.credit_note_authorized' : 'fiscal.credit_note_rejected',
    entityType: 'fiscal_invoice',
    entityId: draft.id,
    after: { status: outcome.status, cufe: outcome.cufe },
    metadata: { invoice_number: invoiceNumber, parent_invoice_id: parent.id, reason },
    requestId: input.requestId,
  });

  return { invoice: updated.data as unknown as FiscalInvoiceRow, alreadyExisted: false };
}

/** Marca como pagadas las facturas autorizadas cuyo cargo quedó saldado. */
export async function syncFiscalInvoiceStatus(
  service: SupabaseClient,
  communityId: string,
): Promise<number> {
  const { data, error } = await service.rpc('sync_fiscal_invoice_payments', {
    p_community_id: communityId,
  });
  if (error) return 0;
  return Number(data ?? 0);
}
