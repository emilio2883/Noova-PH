import { getCommunityRole } from '@/lib/api/community-access';
import { apiError, errorResponse, jsonOk, readJsonBody, requireApiContext } from '@/lib/api/http';
import { dateInPanama } from '@/modules/billing/statement';
import { isAdminRole } from '@/modules/communities/members';
import {
  isOfxStatement,
  parseBankStatementCsv,
  parseOfxBankStatement,
  proposeMatches,
  summarizeProposals,
  type ReconciliationCandidate,
} from '@/modules/payments/reconcile';

type RouteParams = { params: Promise<{ id: string }> };

type PaymentRow = {
  id: string;
  net_cents: number | string;
  paid_at: string;
  provider_ref: string;
  method: string;
  receipt_folio: string;
  units: { code: string } | null;
};

type StatementResult = {
  statement_id: string;
  file_name: string;
  rows_imported: number;
  transactions: Array<{
    id: string;
    date: string;
    description: string;
    amount_cents: number | string;
    reference: string | null;
  }>;
};

/**
 * POST /api/communities/:id/bank-statements — importa un extracto CSV y devuelve
 * propuestas de conciliación banco ↔ pagos (revisión humana antes de confirmar).
 */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.bank-statements.import');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId } = auth.ctx;

  const role = await getCommunityRole(supabase, user.id, id);
  if (!role) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!isAdminRole(role)) {
    return apiError(403, 'FORBIDDEN', 'Tu rol no permite importar extractos bancarios');
  }

  const body = await readJsonBody<{ file_name?: string; csv?: string }>(request);
  if (!body.ok) return body.response;

  const csv = typeof body.data.csv === 'string' ? body.data.csv : '';
  const ofx = isOfxStatement(csv);
  const parsed = ofx ? parseOfxBankStatement(csv) : parseBankStatementCsv(csv);
  if (parsed.errors.length > 0) {
    return apiError(422, 'DOMAIN_RULE', 'El extracto tiene errores de formato', { errors: parsed.errors });
  }
  if (parsed.rows.length === 0) {
    return apiError(422, 'DOMAIN_RULE', 'El extracto no tiene movimientos');
  }

  const { data, error } = await supabase.rpc('import_bank_statement', {
    p_community_id: id,
    p_file_name: (body.data.file_name ?? '').trim() || (ofx ? 'extracto.ofx' : 'extracto.csv'),
    p_rows: parsed.rows.map((row) => ({
      date: row.date,
      description: row.description,
      amount_cents: row.amountCents,
      reference: row.reference ?? '',
    })),
  });
  if (error) return errorResponse(error);
  const statement = data as StatementResult;

  const [paymentsResult, matchedResult] = await Promise.all([
    supabase
      .from('payments')
      .select('id, net_cents, paid_at, provider_ref, method, receipt_folio, units(code)')
      .eq('community_id', id)
      .eq('status', 'succeeded')
      .order('paid_at', { ascending: false })
      .limit(500),
    supabase
      .from('bank_transactions')
      .select('matched_payment_id')
      .eq('community_id', id)
      .not('matched_payment_id', 'is', null),
  ]);
  if (paymentsResult.error) return errorResponse(paymentsResult.error);
  if (matchedResult.error) return errorResponse(matchedResult.error);

  const alreadyMatched = new Set(
    ((matchedResult.data ?? []) as Array<{ matched_payment_id: string | null }>)
      .map((row) => row.matched_payment_id)
      .filter((value): value is string => Boolean(value)),
  );

  const candidates: ReconciliationCandidate[] = ((paymentsResult.data ?? []) as unknown as PaymentRow[])
    .filter((payment) => !alreadyMatched.has(payment.id))
    .map((payment) => ({
      id: payment.id,
      kind: 'payment' as const,
      amountCents: Number(payment.net_cents),
      date: dateInPanama(payment.paid_at),
      reference: payment.provider_ref,
      label: `${payment.units?.code ?? '—'} · ${payment.method} · ${payment.receipt_folio}`,
    }));

  const transactions = statement.transactions.map((transaction) => ({
    id: transaction.id,
    date: transaction.date,
    description: transaction.description,
    amountCents: Number(transaction.amount_cents),
    reference: transaction.reference,
  }));
  const proposals = proposeMatches(transactions, candidates);
  const summary = summarizeProposals(proposals);

  return jsonOk(
    {
      statement: {
        id: statement.statement_id,
        file_name: statement.file_name,
        rows_imported: statement.rows_imported,
      },
      transactions,
      proposals,
      summary,
    },
    requestId,
    201,
  );
}
