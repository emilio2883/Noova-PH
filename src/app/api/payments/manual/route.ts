import { randomUUID } from 'node:crypto';
import { getCommunityRole } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';
import { DomainValidationError } from '@/lib/errors';
import { createServiceClient } from '@/lib/payments/supabase-admin';
import { assertIsoDate } from '@/modules/billing/late-fees';
import { isAdminRole } from '@/modules/communities/members';

type UnitRow = { id: string; community_id: string; code: string };

/**
 * POST /api/payments/manual — pago en efectivo o transferencia registrado por
 * administración (FR-032). Aplica FIFO y genera recibo en el libro mayor.
 */
export async function POST(request: Request) {
  const auth = await requireApiContext(request, 'api.payments.manual');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const body = await readJsonBody<{
    unit_id?: string;
    amount_cents?: number | string;
    method?: string;
    reference?: string;
    paid_at?: string;
    idempotency_key?: string;
    attachment_path?: string;
    attachment_name?: string;
  }>(request);
  if (!body.ok) return body.response;

  try {
    const unitId = String(body.data.unit_id ?? '').trim();
    if (!unitId) throw new DomainValidationError('unit_id', 'La unidad es obligatoria');
    const method = String(body.data.method ?? '');
    if (method !== 'cash' && method !== 'transfer') {
      throw new DomainValidationError('method', 'Método inválido (cash o transfer)');
    }
    const amountCents = Number(body.data.amount_cents);
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
      throw new DomainValidationError('amount_cents', 'El monto debe ser un entero positivo en centavos');
    }

    const { data: unitData, error: unitError } = await supabase
      .from('units')
      .select('id, community_id, code')
      .eq('id', unitId)
      .maybeSingle();
    if (unitError) return errorResponse(unitError);
    const unit = unitData as unknown as UnitRow | null;
    if (!unit) return apiError(404, 'NOT_FOUND', 'Unidad no encontrada');

    const role = await getCommunityRole(supabase, user.id, unit.community_id);
    if (!role || !isAdminRole(role)) {
      return apiError(403, 'FORBIDDEN', 'Tu rol no permite registrar pagos manuales');
    }

    const reference =
      typeof body.data.reference === 'string' && body.data.reference.trim() !== ''
        ? body.data.reference.trim().slice(0, 80)
        : `manual-${unit.code}-${randomUUID().slice(0, 8)}`;
    const paidAt =
      typeof body.data.paid_at === 'string' && body.data.paid_at.trim() !== ''
        ? `${assertIsoDate(body.data.paid_at.trim(), 'paid_at')}T12:00:00.000Z`
        : null;
    const idempotencyKey =
      (request.headers.get('idempotency-key') ?? body.data.idempotency_key ?? '').trim() ||
      `manual:${randomUUID()}`;

    const { data, error } = await supabase.rpc('apply_payment', {
      p_community_id: unit.community_id,
      p_intent_id: null,
      p_unit_id: unitId,
      p_provider: 'manual',
      p_method: method,
      p_provider_ref: reference,
      p_amount_cents: amountCents,
      p_idempotency_key: idempotencyKey,
      p_paid_at: paidAt,
    });
    if (error) return errorResponse(error);

    // Evidencia adjunta (FR-032): el archivo ya vive en Storage bajo la PH;
    // aquí se asocia al pago recién creado.
    const attachmentPath =
      typeof body.data.attachment_path === 'string' ? body.data.attachment_path.trim() : '';
    if (attachmentPath.startsWith(`${unit.community_id}/`)) {
      const service = createServiceClient();
      if (service) {
        const paymentRow = await service
          .from('payments')
          .select('id')
          .eq('community_id', unit.community_id)
          .eq('provider_ref', reference)
          .maybeSingle();
        const paymentId = (paymentRow.data as { id?: string } | null)?.id;
        if (paymentId) {
          await service.from('payment_evidence').insert({
            community_id: unit.community_id,
            payment_id: paymentId,
            file_path: attachmentPath.slice(0, 400),
            file_name: (body.data.attachment_name ?? 'comprobante').slice(0, 200),
            uploaded_by_person_id: null,
          });
        }
      }
    }

    // Confirmar reservas pagadas y facturas saldadas tras un pago manual (US8/US10).
    await supabase.rpc('sync_reservation_payments', { p_community_id: unit.community_id });
    await supabase.rpc('sync_fiscal_invoice_payments', { p_community_id: unit.community_id });
    return jsonOk({ payment: data }, requestId, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
