import {
  COEFFICIENT_TOTAL_BPS,
  DomainValidationError,
  normalizeUnitCode,
} from '@/modules/communities/communities';
import { normalizePhoneE164 } from '@/modules/communities/members';

/**
 * Importador CSV de estructura (US1 / FR-009).
 * Formato esperado: `torre, unidad, área, coeficiente, propietario, email, teléfono`.
 * El coeficiente se expresa en porcentaje (hasta 2 decimales) y se convierte a bps.
 */

export type CsvCanonicalField =
  | 'tower'
  | 'code'
  | 'area'
  | 'coefficient'
  | 'owner'
  | 'email'
  | 'phone';

const HEADER_ALIASES: Record<string, CsvCanonicalField> = {
  torre: 'tower',
  tower: 'tower',
  edificio: 'tower',
  unidad: 'code',
  unit: 'code',
  codigo: 'code',
  code: 'code',
  area: 'area',
  area_m2: 'area',
  coeficiente: 'coefficient',
  coefficient: 'coefficient',
  coeficiente_pct: 'coefficient',
  propietario: 'owner',
  owner: 'owner',
  nombre: 'owner',
  email: 'email',
  correo: 'email',
  telefono: 'phone',
  phone: 'phone',
};

const REQUIRED_FIELDS: CsvCanonicalField[] = ['tower', 'code', 'coefficient'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface CsvUnitRow {
  line: number;
  tower: string;
  code: string;
  areaM2: number | null;
  coefficientBps: number;
  ownerName: string | null;
  ownerEmail: string | null;
  ownerPhone: string | null;
}

export interface CsvRowError {
  line: number;
  field: string | null;
  code: string;
  message: string;
}

export interface ImportSummary {
  totalRows: number;
  validRows: number;
  errorCount: number;
  coefficientSumBps: number;
  coefficientSumOk: boolean;
  towers: number;
  unitsWithOwner: number;
  ready: boolean;
}

export interface ParsedUnitsCsv {
  rows: CsvUnitRow[];
  errors: CsvRowError[];
  summary: ImportSummary;
}

export interface CsvRecord {
  line: number;
  fields: string[];
}

export function normalizeHeader(header: string): string {
  return header
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '_');
}

/** Parser CSV mínimo (RFC 4180): comillas dobles, comas y saltos de línea dentro de comillas. */
export function parseCsvRecords(text: string): CsvRecord[] {
  const src = text.replace(/^\uFEFF/, '');
  const records: CsvRecord[] = [];
  let fields: string[] = [];
  let field = '';
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;

  const pushField = () => {
    fields.push(field);
    field = '';
  };
  const pushRecord = () => {
    pushField();
    if (fields.some((value) => value.trim().length > 0)) {
      records.push({ line: recordLine, fields });
    }
    fields = [];
  };

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i] ?? '';
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === '\n') line += 1;
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      pushField();
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      pushRecord();
      line += 1;
      recordLine = line;
    } else {
      field += ch;
    }
  }
  pushRecord();
  return records;
}

/** Convierte un porcentaje ("25", "12.5", "12,5 %") a puntos base sin usar float. */
export function parsePercentToBps(raw: string): number {
  const cleaned = raw
    .trim()
    .replace(/%$/, '')
    .trim()
    .replace(',', '.');
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) {
    throw new DomainValidationError(
      'coefficient',
      `Coeficiente inválido: "${raw}" (usa porcentaje con hasta 2 decimales, ej. 25 o 12.5)`,
    );
  }
  const whole = Number(match[1]);
  const fraction = (match[2] ?? '').padEnd(2, '0');
  const bps = whole * 100 + Number(fraction || '0');
  if (bps > COEFFICIENT_TOTAL_BPS) {
    throw new DomainValidationError(
      'coefficient',
      `El coeficiente no puede superar 100 % (recibido: ${raw.trim()})`,
    );
  }
  return bps;
}

export function parseAreaM2(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  if (!cleaned) return null;
  const match = /^(\d{1,6})(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) {
    throw new DomainValidationError('area', `Área inválida: "${raw.trim()}"`);
  }
  const value = Number(`${match[1]}.${(match[2] ?? '0').padEnd(2, '0')}`);
  if (value > 1_000_000) {
    throw new DomainValidationError('area', 'El área es demasiado grande');
  }
  return value;
}

function summarize(rows: CsvUnitRow[], errors: CsvRowError[], totalRows: number, toleranceBps: number): ImportSummary {
  const coefficientSumBps = rows.reduce((sum, row) => sum + row.coefficientBps, 0);
  const coefficientSumOk = Math.abs(COEFFICIENT_TOTAL_BPS - coefficientSumBps) <= toleranceBps;
  return {
    totalRows,
    validRows: rows.length,
    errorCount: errors.length,
    coefficientSumBps,
    coefficientSumOk,
    towers: new Set(rows.map((row) => row.tower)).size,
    unitsWithOwner: rows.filter((row) => row.ownerName || row.ownerEmail || row.ownerPhone).length,
    ready: errors.length === 0 && rows.length > 0 && coefficientSumOk,
  };
}

export function parseUnitsCsv(
  csvText: string,
  options: { toleranceBps?: number } = {},
): ParsedUnitsCsv {
  const toleranceBps = options.toleranceBps ?? 0;
  const records = parseCsvRecords(csvText);

  if (records.length === 0) {
    return {
      rows: [],
      errors: [{ line: 1, field: null, code: 'EMPTY_FILE', message: 'El archivo CSV está vacío' }],
      summary: summarize([], [{ line: 1, field: null, code: 'EMPTY_FILE', message: '' }], 0, toleranceBps),
    };
  }

  const headerRecord = records[0];
  const header = headerRecord?.fields ?? [];
  const columnIndex = new Map<CsvCanonicalField, number>();
  header.forEach((rawHeader, index) => {
    const canonical = HEADER_ALIASES[normalizeHeader(rawHeader)];
    if (canonical && !columnIndex.has(canonical)) columnIndex.set(canonical, index);
  });

  const errors: CsvRowError[] = [];
  for (const required of REQUIRED_FIELDS) {
    if (!columnIndex.has(required)) {
      errors.push({
        line: headerRecord?.line ?? 1,
        field: required,
        code: 'MISSING_COLUMN',
        message: `Falta la columna obligatoria "${required}"`,
      });
    }
  }
  if (errors.length > 0) {
    return { rows: [], errors, summary: summarize([], errors, 0, toleranceBps) };
  }

  const rows: CsvUnitRow[] = [];
  const seenCodes = new Set<string>();
  const dataRecords = records.slice(1);

  for (const record of dataRecords) {
    const rowErrors: CsvRowError[] = [];
    const cell = (field: CsvCanonicalField): string => {
      const index = columnIndex.get(field);
      return index === undefined ? '' : (record.fields[index] ?? '');
    };

    const tower = cell('tower').trim();
    if (!tower) {
      rowErrors.push({ line: record.line, field: 'tower', code: 'TOWER_REQUIRED', message: 'La torre es obligatoria' });
    } else if (tower.length > 80) {
      rowErrors.push({ line: record.line, field: 'tower', code: 'TOWER_TOO_LONG', message: 'La torre excede 80 caracteres' });
    }

    const code = normalizeUnitCode(cell('code'));
    if (!code) {
      rowErrors.push({ line: record.line, field: 'code', code: 'UNIT_REQUIRED', message: 'La unidad es obligatoria' });
    } else if (code.length > 20) {
      rowErrors.push({ line: record.line, field: 'code', code: 'UNIT_TOO_LONG', message: 'La unidad excede 20 caracteres' });
    } else if (seenCodes.has(code)) {
      rowErrors.push({ line: record.line, field: 'code', code: 'DUPLICATE_UNIT', message: `Unidad duplicada en el archivo: ${code}` });
    }
    if (code) seenCodes.add(code);

    let coefficientBps = 0;
    try {
      coefficientBps = parsePercentToBps(cell('coefficient'));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Coeficiente inválido';
      rowErrors.push({ line: record.line, field: 'coefficient', code: 'INVALID_COEFFICIENT', message });
    }

    let areaM2: number | null = null;
    try {
      areaM2 = parseAreaM2(cell('area'));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Área inválida';
      rowErrors.push({ line: record.line, field: 'area', code: 'INVALID_AREA', message });
    }

    const ownerName = cell('owner').trim() || null;
    const ownerEmailRaw = cell('email').trim().toLowerCase();
    let ownerEmail: string | null = ownerEmailRaw || null;
    if (ownerEmail && !EMAIL_RE.test(ownerEmail)) {
      rowErrors.push({ line: record.line, field: 'email', code: 'INVALID_EMAIL', message: `Correo inválido: ${ownerEmailRaw}` });
      ownerEmail = null;
    }

    let ownerPhone: string | null = null;
    try {
      ownerPhone = normalizePhoneE164(cell('phone'));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Teléfono inválido';
      rowErrors.push({ line: record.line, field: 'phone', code: 'INVALID_PHONE', message });
    }

    const hasOwnerData = Boolean(ownerName || ownerEmailRaw || ownerPhone);
    if (hasOwnerData && !ownerName && !ownerEmailRaw) {
      rowErrors.push({
        line: record.line,
        field: 'owner',
        code: 'OWNER_REQUIRED',
        message: 'Indica el nombre o el correo del propietario',
      });
    }

    if (rowErrors.length === 0) {
      rows.push({
        line: record.line,
        tower,
        code,
        areaM2,
        coefficientBps,
        ownerName,
        ownerEmail,
        ownerPhone,
      });
    } else {
      errors.push(...rowErrors);
    }
  }

  if (dataRecords.length === 0) {
    errors.push({ line: 2, field: null, code: 'NO_ROWS', message: 'El CSV no contiene filas de unidades' });
  }

  return { rows, errors, summary: summarize(rows, errors, dataRecords.length, toleranceBps) };
}

export interface ImportRowPayload {
  tower: string;
  code: string;
  area_m2: number | null;
  coefficient_bps: number;
  owner_name: string | null;
  owner_email: string | null;
  owner_phone: string | null;
}

/** Traduce las filas validadas al payload que consume la RPC `import_community_rows`. */
export function toImportPayload(rows: readonly CsvUnitRow[]): ImportRowPayload[] {
  return rows.map((row) => ({
    tower: row.tower,
    code: row.code,
    area_m2: row.areaM2,
    coefficient_bps: row.coefficientBps,
    owner_name: row.ownerName,
    owner_email: row.ownerEmail,
    owner_phone: row.ownerPhone,
  }));
}
