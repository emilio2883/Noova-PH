import type { SupabaseClient } from '@supabase/supabase-js';
import type { Currency } from '@/lib/money';

export interface ReceiptAllocationLine {
  folio: string;
  description: string;
  amountCents: number;
}

export interface ReceiptData {
  receiptId: string;
  folio: string;
  communityName: string;
  currency: Currency;
  unitCode: string;
  method: string;
  provider: string;
  issuedAt: string;
  paidAt: string;
  /** Lo que pagó el residente (monto aplicado + comisión si la paga él). */
  amountCents: number;
  appliedCents: number;
  feeCents: number;
  feePayer: string;
  netCents: number;
  allocations: ReceiptAllocationLine[];
}

type ReceiptRow = {
  id: string;
  folio: string;
  amount_cents: number | string;
  method: string;
  issued_at: string;
  metadata: Record<string, unknown> | null;
  payment_id: string;
  communities: { name: string; currency: string } | null;
  units: { code: string } | null;
  payments: {
    provider: string;
    provider_ref: string;
    fee_cents: number | string;
    net_cents: number | string;
    fee_payer: string;
    paid_at: string;
  } | null;
};

type AllocationRow = {
  amount_cents: number | string;
  charges: { folio: string; description: string } | null;
};

/** Carga un recibo con RLS (solo si el usuario puede verlo); null → 404. */
export async function loadReceipt(
  supabase: SupabaseClient,
  receiptId: string,
): Promise<ReceiptData | null> {
  const { data: receiptData, error } = await supabase
    .from('receipts')
    .select(
      'id, folio, amount_cents, method, issued_at, metadata, payment_id, communities(name, currency), units(code), payments(provider, provider_ref, fee_cents, net_cents, fee_payer, paid_at)',
    )
    .eq('id', receiptId)
    .maybeSingle();
  if (error) throw error;
  const row = receiptData as unknown as ReceiptRow | null;
  if (!row) return null;

  const { data: allocationData, error: allocationError } = await supabase
    .from('payment_allocations')
    .select('amount_cents, charges(folio, description)')
    .eq('payment_id', row.payment_id);
  if (allocationError) throw allocationError;

  const metadata = row.metadata ?? {};
  const amountValue = (key: string): number =>
    typeof metadata[key] === 'number' || typeof metadata[key] === 'string'
      ? Number(metadata[key])
      : 0;

  const currency: Currency = row.communities?.currency === 'PAB' ? 'PAB' : 'USD';
  const allocations = ((allocationData ?? []) as unknown as AllocationRow[]).map((line) => ({
    folio: line.charges?.folio ?? '—',
    description: line.charges?.description ?? 'Aplicación de pago',
    amountCents: Number(line.amount_cents),
  }));

  return {
    receiptId: row.id,
    folio: row.folio,
    communityName: row.communities?.name ?? 'Comunidad',
    currency,
    unitCode: row.units?.code ?? '—',
    method: row.method,
    provider: row.payments?.provider ?? 'manual',
    issuedAt: row.issued_at,
    paidAt: row.payments?.paid_at ?? row.issued_at,
    amountCents: Number(row.amount_cents),
    appliedCents: amountValue('amount_applied_cents'),
    feeCents: amountValue('fee_cents'),
    feePayer: String(metadata.fee_payer ?? row.payments?.fee_payer ?? 'community'),
    netCents: amountValue('net_cents'),
    allocations,
  };
}
