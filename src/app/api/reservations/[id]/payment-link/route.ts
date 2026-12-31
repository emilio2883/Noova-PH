import { getCommunityMembership } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, publicOrigin, requireApiContext } from '@/lib/api/http';
import { CheckoutUnavailableError, createCheckoutForAmount } from '@/lib/payments/checkout';
import { createServiceClient } from '@/lib/payments/supabase-admin';

type RouteParams = { params: Promise<{ id: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ReservationRow {
  id: string;
  community_id: string;
  unit_id: string | null;
  amenity_id: string;
  charge_id: string | null;
  status: string;
  reservation_date: string;
  start_time: string;
  total_cents: number | string;
}

/**
 * POST /api/reservations/:id/payment-link — genera el enlace de pago de una
 * reserva pendiente (FR-045): intención por el monto exacto del cargo de la
 * reserva. La reserva se confirma solo cuando el webhook aplica el pago.
 */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.reservations.payment_link');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;
  if (!UUID_RE.test(id)) return apiError(404, 'NOT_FOUND', 'Reserva no encontrada');

  const lookup = await supabase
    .from('reservations')
    .select('id, community_id, unit_id, amenity_id, charge_id, status, reservation_date, start_time, total_cents')
    .eq('id', id)
    .maybeSingle();
  const reservation = lookup.data as unknown as ReservationRow | null;
  if (!reservation) return apiError(404, 'NOT_FOUND', 'Reserva no encontrada');

  const membership = await getCommunityMembership(supabase, user.id, reservation.community_id);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Reserva no encontrada');
  if (reservation.status !== 'pending_payment' || !reservation.charge_id || !reservation.unit_id) {
    return apiError(409, 'CONFLICT', 'La reserva no tiene un pago pendiente');
  }

  const service = createServiceClient();
  if (!service) return apiError(503, 'UNAVAILABLE', 'Falta configurar SUPABASE_SERVICE_ROLE_KEY');

  try {
    const [chargeResult, allocationResult, amenityResult, communityResult] = await Promise.all([
      service
        .from('charges')
        .select('id, amount_cents, status')
        .eq('id', reservation.charge_id)
        .eq('community_id', reservation.community_id)
        .maybeSingle(),
      service
        .from('payment_allocations')
        .select('amount_cents, payments!inner(status)')
        .eq('community_id', reservation.community_id)
        .eq('charge_id', reservation.charge_id)
        .eq('payments.status', 'succeeded'),
      service
        .from('amenities')
        .select('name')
        .eq('id', reservation.amenity_id)
        .eq('community_id', reservation.community_id)
        .maybeSingle(),
      service
        .from('communities')
        .select('currency')
        .eq('id', reservation.community_id)
        .maybeSingle(),
    ]);
    const charge = chargeResult.data as { amount_cents: number | string; status: string } | null;
    if (!charge || charge.status === 'void' || charge.status === 'paid') {
      return apiError(409, 'CONFLICT', 'La reserva ya no tiene saldo pendiente');
    }
    const paidCents = ((allocationResult.data ?? []) as unknown as Array<{ amount_cents: number | string }>).reduce(
      (sum, row) => sum + Number(row.amount_cents),
      0,
    );
    const amountCents = Number(charge.amount_cents) - paidCents;
    if (amountCents <= 0) return apiError(409, 'CONFLICT', 'La reserva ya está pagada');
    const amenityName = (amenityResult.data as { name?: string } | null)?.name ?? 'Área común';
    const currency = (communityResult.data as { currency?: string } | null)?.currency === 'PAB' ? 'PAB' : 'USD';

    // La RPC create_payment_intent exige auth.uid() (AUTH_REQUIRED con service role):
    // se invoca con el cliente de la sesión; las lecturas sí usan service role.
    const checkout = await createCheckoutForAmount(supabase, {
      communityId: reservation.community_id,
      unitId: reservation.unit_id,
      amountCents,
      currency,
      description: `Reserva ${amenityName} ${reservation.reservation_date} ${reservation.start_time}`,
      appUrl: publicOrigin(request),
      providerId: null,
      feePayer: 'resident',
      idempotencyKey: `reservation:${reservation.id}:${Date.now()}`,
    });
    return jsonOk(
      {
        intent_id: checkout.intentId,
        checkout_url: checkout.checkoutUrl,
        amount_cents: checkout.amountCents,
        fee_cents: checkout.feeCents,
      },
      requestId,
      201,
    );
  } catch (error) {
    if (error instanceof CheckoutUnavailableError) {
      return apiError(503, 'UNAVAILABLE', error.message);
    }
    return errorResponse(error);
  }
}
