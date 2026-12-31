/**
 * Extracción determinista de campos de gasto desde el texto de una factura
 * (respaldo del modelo de visión Qwen3-VL y base de los tests): proveedor,
 * fecha, monto en centavos, ITBMS, categoría sugerida y confianza.
 */
export interface ExtractedExpense {
  vendor: string;
  expenseDate: string;
  amountCents: number;
  taxCents: number;
  currency: 'USD' | 'PAB';
  category: string;
  confidencePct: number;
}

const VENDOR_RULES: Array<{ pattern: RegExp; vendor: string; category: string }> = [
  { pattern: /\b(id aan|idaan)\b|acueducto|agua potable/i, vendor: 'IDAAN', category: 'Servicios básicos' },
  { pattern: /\bensa\b|naturgy|electricidad|energia/i, vendor: 'ENSA', category: 'Electricidad' },
  { pattern: /cable onda|tigo|claro|mas movil|\+movil/i, vendor: 'Telecomunicaciones', category: 'Telecomunicaciones' },
  { pattern: /aseo|recoleccion de basura|urbana/i, vendor: 'Aseo', category: 'Aseo' },
  { pattern: /vigilancia|seguridad|prosegur/i, vendor: 'Vigilancia', category: 'Vigilancia' },
  { pattern: /ascensor|otis|schindler/i, vendor: 'Ascensores', category: 'Mantenimiento' },
  { pattern: /plomeria|fontaneria|fuga/i, vendor: 'Plomería', category: 'Mantenimiento' },
  { pattern: /jardineria|poda|jardin/i, vendor: 'Jardinería', category: 'Jardinería' },
  { pattern: /fumigaci[oó]n|plagas/i, vendor: 'Fumigación', category: 'Mantenimiento' },
];

/** Convierte un monto escrito (`1,234.56`, `45.00`, `45,50`, `B/ 45`) a centavos. */
export function parseAmountToCents(raw: string): number | null {
  const cleaned = raw.replace(/[^\d.,]/g, '').trim();
  if (cleaned === '') return null;
  let normalized = cleaned;
  const hasDot = cleaned.includes('.');
  const hasComma = cleaned.includes(',');
  if (hasDot && hasComma) {
    normalized = cleaned.replace(/,/g, '');
  } else if (hasComma) {
    const parts = cleaned.split(',');
    const last = parts[parts.length - 1] ?? '';
    normalized = last.length === 2 ? cleaned.replace(',', '.') : cleaned.replace(/,/g, '');
  }
  const match = normalized.match(/^(\d+)(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  const whole = Number(match[1]);
  const fraction = (match[2] ?? '').padEnd(2, '0');
  if (!Number.isSafeInteger(whole)) return null;
  const cents = whole * 100 + Number(fraction);
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

function normalizeDate(raw: string): string | null {
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) return raw;
    return null;
  }
  const dmy = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  return null;
}

function cleanVendor(raw: string): string | null {
  const vendor = raw
    .replace(/^[\s:=-]+/, '')
    .split(/[\n,;|]/)[0]
    ?.replace(/\s+/g, ' ')
    .trim();
  if (!vendor) return null;
  return vendor.slice(0, 80);
}

/**
 * Extrae los campos de gasto de un texto de factura/recibo. Devuelve null si
 * no se puede determinar un monto positivo.
 */
export function extractExpenseFields(text: string, fallbackDate: string): ExtractedExpense | null {
  const clean = text.trim();
  if (clean.length < 5) return null;

  let amountCents: number | null = null;
  const amountMatch = clean.match(
    /(?:monto|total(?:\s+a\s+pagar)?|importe|valor)\s*[:=]?\s*(?:b\/\.?|usd|us\$|\$)?\s*([\d][\d.,]*)/i,
  );
  if (amountMatch?.[1]) amountCents = parseAmountToCents(amountMatch[1]);
  if (amountCents === null) {
    const generic = clean.match(/\b(\d{1,3}(?:,\d{3})*\.\d{2})\b/);
    if (generic?.[1]) amountCents = parseAmountToCents(generic[1]);
  }
  if (amountCents === null) return null;

  let expenseDate: string | null = null;
  const explicitDate = clean.match(
    /(?:fecha\s*[:=]?\s*)?(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})/,
  );
  if (explicitDate?.[1]) expenseDate = normalizeDate(explicitDate[1]);
  if (expenseDate === null) expenseDate = fallbackDate;

  let vendor: string | null = null;
  let category = 'General';
  const vendorMatch = clean.match(/proveedor\s*[:=]\s*([^\n]+)/i);
  if (vendorMatch?.[1]) vendor = cleanVendor(vendorMatch[1]);
  if (vendor === null) {
    for (const rule of VENDOR_RULES) {
      if (rule.pattern.test(clean)) {
        vendor = rule.vendor;
        category = rule.category;
        break;
      }
    }
  }
  if (vendor === null) {
    vendor = cleanVendor(clean.split('\n')[0] ?? '') ?? 'Proveedor por confirmar';
  }

  let taxCents = 0;
  const taxMatch = clean.match(/(?:itbms|impuesto|iva)\s*[:=]?\s*(?:b\/\.?|usd|us\$|\$)?\s*([\d][\d.,]*)/i);
  if (taxMatch?.[1]) {
    taxCents = parseAmountToCents(taxMatch[1]) ?? 0;
  } else if (/itbms|impuesto|iva/i.test(clean)) {
    taxCents = Math.round((amountCents * 700) / 10_700);
  }

  const currency: 'USD' | 'PAB' = /\bpab\b|balboa/i.test(clean) ? 'PAB' : 'USD';
  const hasExplicitDate = explicitDate?.[1] !== undefined;
  const knownVendor = VENDOR_RULES.some((rule) => rule.vendor === vendor);

  let confidencePct = 40;
  if (amountMatch?.[1]) confidencePct += 20;
  if (knownVendor) confidencePct += 20;
  if (hasExplicitDate) confidencePct += 15;
  if (vendorMatch?.[1]) confidencePct += 10;
  confidencePct = Math.min(95, confidencePct);

  return { vendor, expenseDate, amountCents, taxCents, currency, category, confidencePct };
}

/** Categoría sugerida para un ticket PQRS (usada por el asistente). */
export function suggestTicketCategory(text: string): string {
  const lower = text.toLowerCase();
  if (/fuga|agua|tuber[ií]a|ba[nñ]o|plomer/.test(lower)) return 'plomería';
  if (/luz|el[eé]ctric|bombillo|breaker|apag[oó]n/.test(lower)) return 'electricidad';
  if (/ascensor|elevador/.test(lower)) return 'ascensor';
  if (/basura|aseo|limpieza/.test(lower)) return 'aseo';
  if (/ruido|m[uú]sica|fiesta/.test(lower)) return 'convivencia';
  return 'general';
}
