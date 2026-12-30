import { getCommunityMembership } from '@/lib/api/community-access';
import {
  apiError,
  errorResponse,
  jsonOk,
  readJsonBody,
  requireApiContext,
} from '@/lib/api/http';
import { COEFFICIENT_TOTAL_BPS } from '@/modules/communities/communities';
import {
  parseUnitsCsv,
  toImportPayload,
  type CsvRowError,
} from '@/modules/communities/import';
import { isAdminRole } from '@/modules/communities/members';

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/communities/:id/units/import?confirm=true
 * Acepta multipart/form-data (`file`, `tolerance_bps`) o JSON (`{ csv, tolerance_bps }`).
 * Sin `confirm` devuelve vista previa; con `confirm=true` aplica la importación atómica.
 */
export async function POST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireApiContext(request, 'api.units.import');
  if (!auth.ok) return auth.response;
  const { supabase, user, requestId, log } = auth.ctx;

  const membership = await getCommunityMembership(supabase, user.id, id);
  if (!membership) return apiError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  if (!isAdminRole(membership.role)) {
    return apiError(403, 'FORBIDDEN', 'Tu rol no permite importar unidades');
  }

  const url = new URL(request.url);
  const confirm = url.searchParams.get('confirm') === 'true';

  let csvText = '';
  let toleranceBps = 0;
  try {
    const contentType = request.headers.get('content-type') ?? '';
    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      const file = form.get('file');
      csvText = typeof file === 'string' ? file : file ? await file.text() : '';
      const tolerance = form.get('tolerance_bps');
      if (typeof tolerance === 'string' && tolerance.trim() !== '') {
        toleranceBps = Number(tolerance);
      }
    } else {
      const body = await readJsonBody<{ csv?: string; tolerance_bps?: number }>(request);
      if (!body.ok) return body.response;
      csvText = typeof body.data.csv === 'string' ? body.data.csv : '';
      if (body.data.tolerance_bps !== undefined) toleranceBps = Number(body.data.tolerance_bps);
    }
  } catch {
    return apiError(400, 'VALIDATION_ERROR', 'No se pudo leer el archivo CSV');
  }

  if (!Number.isInteger(toleranceBps) || toleranceBps < 0 || toleranceBps > 500) {
    return apiError(422, 'DOMAIN_RULE', 'La tolerancia debe estar entre 0 y 500 bps');
  }
  if (!csvText.trim()) {
    return apiError(422, 'DOMAIN_RULE', 'El CSV está vacío');
  }

  const parsed = parseUnitsCsv(csvText, { toleranceBps });

  const { data: existingUnits, error: existingError } = await supabase
    .from('units')
    .select('code, coefficient_bps')
    .eq('community_id', id);
  if (existingError) return errorResponse(existingError);

  const existing = (existingUnits ?? []) as Array<{ code: string; coefficient_bps: number }>;
  const existingCodes = new Set(existing.map((unit) => unit.code));
  const existingSum = existing.reduce((sum, unit) => sum + unit.coefficient_bps, 0);

  const existingErrors: CsvRowError[] = parsed.rows
    .filter((row) => existingCodes.has(row.code))
    .map((row) => ({
      line: row.line,
      field: 'code',
      code: 'UNIT_EXISTS',
      message: `La unidad ${row.code} ya existe en la comunidad`,
    }));
  const errors = [...parsed.errors, ...existingErrors];
  const rows = parsed.rows.filter((row) => !existingCodes.has(row.code));
  const rowsSum = rows.reduce((sum, row) => sum + row.coefficientBps, 0);
  const resultingSumBps = existingSum + rowsSum;
  const sumOk = Math.abs(COEFFICIENT_TOTAL_BPS - resultingSumBps) <= toleranceBps;

  const summary = {
    ...parsed.summary,
    validRows: rows.length,
    errorCount: errors.length,
    coefficientSumBps: rowsSum,
    coefficientSumOk: sumOk,
    ready: errors.length === 0 && rows.length > 0 && sumOk,
  };

  if (!confirm) {
    return jsonOk(
      {
        preview: { rows, summary, tolerance_bps: toleranceBps },
        errors,
        existing: {
          units: existing.length,
          sum_bps: existingSum,
          resulting_sum_bps: resultingSumBps,
        },
      },
      requestId,
    );
  }

  if (errors.length > 0) {
    return apiError(422, 'DOMAIN_RULE', 'El CSV tiene errores; corrige las filas antes de confirmar', {
      errors,
    });
  }
  if (!sumOk) {
    return apiError(
      422,
      'DOMAIN_RULE',
      `Los coeficientes deben sumar 100 % (suma resultante ${resultingSumBps} bps)`,
      { resulting_sum_bps: resultingSumBps },
    );
  }
  if (rows.length === 0) {
    return apiError(422, 'DOMAIN_RULE', 'No hay unidades nuevas para importar');
  }

  const { data, error } = await supabase.rpc('import_community_rows', {
    p_community_id: id,
    p_rows: toImportPayload(rows),
    p_tolerance_bps: toleranceBps,
  });
  if (error) {
    log.warn({ err: error.message, community_id: id }, 'import_community_rows failed');
    return errorResponse(error);
  }

  return jsonOk({ applied: true, result: data, preview: { summary } }, requestId, 201);
}
