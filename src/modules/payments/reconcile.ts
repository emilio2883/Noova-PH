/**
 * Importación de extractos bancarios y conciliación asistida (US3 / T038, FR-030).
 * Reglas deterministas: monto + fecha (± días) + referencia. Las propuestas
 * siempre pasan por revisión humana antes de confirmarse.
 */
import { DomainValidationError } from '@/lib/errors';
import { parseCents } from '@/lib/money';

export interface BankRowInput {
  date: string;
  description: string;
  /** Firmado: positivo = crédito (entra), negativo = débito (sale). */
  amountCents: number;
  reference: string | null;
}

export interface BankRowError {
  line: number;
  message: string;
}

export interface BankCsvParseResult {
  rows: BankRowInput[];
  errors: BankRowError[];
}

export interface ReconciliationCandidate {
  id: string;
  kind: 'payment' | 'expense';
  amountCents: number;
  date: string;
  reference: string | null;
  label: string;
}

export type ProposalStatus = 'matched' | 'probable' | 'ambiguous' | 'unmatched';

export interface MatchProposal {
  transactionId: string;
  status: ProposalStatus;
  candidateId: string | null;
  candidateKind: 'payment' | 'expense' | null;
  candidateLabel: string | null;
  confidence: number;
  reason: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ALIASES: Record<string, string[]> = {
  date: ['fecha', 'date', 'fecha_operacion', 'f_operacion'],
  description: ['descripcion', 'description', 'concepto', 'detalle', 'detalle_movimiento'],
  amount: ['monto', 'amount', 'importe'],
  credit: ['credito', 'credit'],
  debit: ['debito', 'debit'],
  reference: ['referencia', 'reference', 'ref', 'documento', 'numero_documento'],
};

function normalizeHeader(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');
}

/** Divide una línea CSV respetando comillas dobles (RFC 4180 simplificado). */
export function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (inQuotes) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ',' || char === ';') {
      fields.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  fields.push(current.trim());
  return fields;
}

export function normalizeBankDate(value: string): string {
  const trimmed = value.trim();
  if (DATE_RE.test(trimmed)) {
    const parsed = new Date(`${trimmed}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === trimmed) {
      return trimmed;
    }
    throw new DomainValidationError('date', `Fecha inválida: ${value}`);
  }
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const parsed = new Date(`${iso}T00:00:00Z`);
    if (
      !Number.isNaN(parsed.getTime()) &&
      parsed.toISOString().slice(0, 10) === iso &&
      parsed.getUTCMonth() + 1 === month
    ) {
      return iso;
    }
  }
  throw new DomainValidationError('date', `Fecha inválida: ${value} (use AAAA-MM-DD o DD/MM/AAAA)`);
}

export function parseSignedCents(value: string): number {
  const normalized = value.trim().replace(/,/g, '');
  const match = /^([+-]?)(\d+)(?:\.(\d{1,2}))?$/.exec(normalized);
  if (!match) {
    throw new DomainValidationError('amount', `Monto inválido: "${value}"`);
  }
  const cents = parseCents(`${match[2] ?? '0'}${match[3] ? `.${match[3]}` : ''}`);
  return match[1] === '-' ? -cents : cents;
}

/**
 * Parsea un extracto bancario CSV con encabezados `fecha, descripcion, monto,
 * referencia` (o columnas `credito`/`debito` separadas). Acepta `,` o `;`.
 */
export function parseBankStatementCsv(csv: string): BankCsvParseResult {
  const lines = csv
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) {
    return { rows: [], errors: [{ line: 1, message: 'El extracto está vacío' }] };
  }
  const headerLine = lines[0] ?? '';
  const headers = splitCsvLine(headerLine).map(normalizeHeader);
  const indexOf = (key: keyof typeof ALIASES): number =>
    headers.findIndex((header) => ALIASES[key]?.includes(header) ?? false);

  const dateIdx = indexOf('date');
  const descriptionIdx = indexOf('description');
  const amountIdx = indexOf('amount');
  const creditIdx = indexOf('credit');
  const debitIdx = indexOf('debit');
  const referenceIdx = indexOf('reference');

  const rows: BankRowInput[] = [];
  const errors: BankRowError[] = [];
  if (dateIdx < 0) errors.push({ line: 1, message: 'Falta la columna de fecha' });
  if (descriptionIdx < 0) errors.push({ line: 1, message: 'Falta la columna de descripción' });
  if (amountIdx < 0 && creditIdx < 0 && debitIdx < 0) {
    errors.push({ line: 1, message: 'Falta la columna de monto (o crédito/débito)' });
  }
  if (errors.length > 0) return { rows: [], errors };

  for (let i = 1; i < lines.length; i += 1) {
    const lineNumber = i + 1;
    const fields = splitCsvLine(lines[i] ?? '');
    try {
      const date = normalizeBankDate(fields[dateIdx] ?? '');
      const description = (fields[descriptionIdx] ?? '').trim();
      if (description.length < 2) {
        throw new DomainValidationError('description', 'La descripción es obligatoria');
      }
      let amountCents: number;
      if (amountIdx >= 0) {
        amountCents = parseSignedCents(fields[amountIdx] ?? '');
      } else {
        const credit = (fields[creditIdx] ?? '').trim();
        const debit = (fields[debitIdx] ?? '').trim();
        const creditCents = credit === '' ? 0 : parseSignedCents(credit);
        const debitCents = debit === '' ? 0 : parseSignedCents(debit);
        amountCents = creditCents - Math.abs(debitCents);
      }
      if (amountCents === 0) {
        throw new DomainValidationError('amount', 'El monto no puede ser cero');
      }
      const reference =
        referenceIdx >= 0 && (fields[referenceIdx] ?? '').trim() !== ''
          ? (fields[referenceIdx] ?? '').trim()
          : null;
      rows.push({ date, description, amountCents, reference });
    } catch (error) {
      errors.push({
        line: lineNumber,
        message: error instanceof Error ? error.message : 'Fila inválida',
      });
    }
  }

  return { rows, errors };
}

function dateDiffDays(a: string, b: string): number {
  return Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;
}

function normalizeReference(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

/**
 * Propone coincidencias banco ↔ pagos/egresos.
 * - Créditos (monto > 0) se comparan contra pagos; débitos contra gastos.
 * - Coincidencia exacta de monto y fecha ±3 días: `matched` (100 si además
 *   coincide la referencia, 90 si no).
 * - Mismo monto dentro de ±7 días: `probable` (70).
 * - Varios candidatos equivalentes sin referencia: `ambiguous` (50).
 */
export function proposeMatches(
  transactions: ReadonlyArray<BankRowInput & { id: string }>,
  candidates: readonly ReconciliationCandidate[],
): MatchProposal[] {
  return transactions.map((transaction) => {
    const wantedKind: 'payment' | 'expense' = transaction.amountCents > 0 ? 'payment' : 'expense';
    const absolute = Math.abs(transaction.amountCents);
    const txReference = normalizeReference(transaction.reference);
    const pool = candidates.filter(
      (candidate) => candidate.kind === wantedKind && Math.abs(candidate.amountCents) === absolute,
    );

    const near = pool.filter((candidate) => dateDiffDays(candidate.date, transaction.date) <= 3);
    const close = pool.filter((candidate) => {
      const diff = dateDiffDays(candidate.date, transaction.date);
      return diff > 3 && diff <= 7;
    });

    const pick = (list: ReconciliationCandidate[]): ReconciliationCandidate | null => {
      if (list.length === 0) return null;
      if (txReference !== '') {
        const byRef = list.filter((candidate) => normalizeReference(candidate.reference) === txReference);
        if (byRef.length === 1) return byRef[0] ?? null;
      }
      const sorted = [...list].sort(
        (a, b) => dateDiffDays(a.date, transaction.date) - dateDiffDays(b.date, transaction.date),
      );
      return sorted[0] ?? null;
    };

    const candidate = pick(near);
    if (candidate) {
      const referenceMatch =
        txReference !== '' && normalizeReference(candidate.reference) === txReference;
      const equivalents = near.filter((item) => {
        if (!referenceMatch) return true;
        return normalizeReference(item.reference) === txReference;
      });
      if (equivalents.length > 1 && !referenceMatch) {
        return {
          transactionId: transaction.id,
          status: 'ambiguous',
          candidateId: candidate.id,
          candidateKind: candidate.kind,
          candidateLabel: candidate.label,
          confidence: 50,
          reason: `Varios ${wantedKind === 'payment' ? 'pagos' : 'gastos'} con el mismo monto y fecha cercana`,
        };
      }
      return {
        transactionId: transaction.id,
        status: 'matched',
        candidateId: candidate.id,
        candidateKind: candidate.kind,
        candidateLabel: candidate.label,
        confidence: referenceMatch ? 100 : 90,
        reason: referenceMatch ? 'Monto, fecha y referencia coinciden' : 'Monto y fecha coinciden (±3 días)',
      };
    }

    const probable = pick(close);
    if (probable) {
      return {
        transactionId: transaction.id,
        status: 'probable',
        candidateId: probable.id,
        candidateKind: probable.kind,
        candidateLabel: probable.label,
        confidence: 70,
        reason: 'Mismo monto dentro de 7 días',
      };
    }

    return {
      transactionId: transaction.id,
      status: 'unmatched',
      candidateId: null,
      candidateKind: null,
      candidateLabel: null,
      confidence: 0,
      reason:
        transaction.amountCents < 0
          ? 'Débito sin gasto registrado que coincida'
          : 'Sin pagos con el mismo monto en ±7 días',
    };
  });
}

/** Detecta si el contenido es un extracto OFX (SGML/XML de banca). */
export function isOfxStatement(content: string): boolean {
  return /<OFX>/i.test(content) || /^OFXHEADER\s*:/im.test(content);
}

function ofxDate(value: string): string | null {
  const match = /^(\d{4})(\d{2})(\d{2})/.exec(value.trim());
  if (!match) return null;
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

/**
 * Parser OFX (FR-030): cada bloque <STMTTRN> aporta fecha (DTPOSTED), monto
 * firmado (TRNAMT), descripción (NAME/MEMO) y referencia (FITID).
 */
export function parseOfxBankStatement(ofx: string): BankCsvParseResult {
  const rows: BankRowInput[] = [];
  const errors: BankRowError[] = [];
  const blocks = ofx.match(/<STMTTRN>[\s\S]*?<\/STMTTRN>/gi) ?? [];
  if (blocks.length === 0) {
    return { rows, errors: [{ line: 1, message: 'El OFX no contiene transacciones <STMTTRN>' }] };
  }
  blocks.forEach((block, index) => {
    const line = index + 1;
    const tag = (name: string): string => {
      const match = new RegExp(`<${name}>\\s*([^<\\r\\n]+)`, 'i').exec(block);
      return match ? (match[1] ?? '').trim() : '';
    };
    const date = ofxDate(tag('DTPOSTED'));
    if (!date) {
      errors.push({ line, message: 'Fecha OFX inválida (DTPOSTED)' });
      return;
    }
    let amountCents: number | null = null;
    try {
      amountCents = parseSignedCents(tag('TRNAMT'));
    } catch {
      amountCents = null;
    }
    if (amountCents === null || amountCents === 0 || Number.isNaN(amountCents)) {
      errors.push({ line, message: `Monto OFX inválido: ${tag('TRNAMT') || '—'}` });
      return;
    }
    const description = (tag('NAME') || tag('MEMO') || 'Movimiento bancario').slice(0, 120);
    const fitId = tag('FITID');
    rows.push({ date, description, amountCents, reference: fitId ? fitId.slice(0, 60) : null });
  });
  return { rows, errors };
}

export function summarizeProposals(proposals: readonly MatchProposal[]): Record<ProposalStatus, number> {
  const summary: Record<ProposalStatus, number> = {
    matched: 0,
    probable: 0,
    ambiguous: 0,
    unmatched: 0,
  };
  for (const proposal of proposals) summary[proposal.status] += 1;
  return summary;
}
