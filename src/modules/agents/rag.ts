/**
 * RAG de documentos de la PH (US5 / T051): troceado con páginas, embedding
 * determinista por hashing (64 dims, sin red; sustituible por embeddings del
 * gateway), similitud coseno y ranking con umbral. La búsqueda SQL filtra
 * siempre por `community_id` (aislamiento Art. I).
 */
export const EMBEDDING_DIMS = 64;
export const RAG_MIN_SCORE = 0.15;

const STOPWORDS = new Set([
  'de', 'la', 'el', 'los', 'las', 'que', 'por', 'para', 'con', 'una', 'uno', 'unos', 'unas',
  'del', 'al', 'se', 'su', 'sus', 'como', 'mas', 'pero', 'sin', 'sobre', 'entre', 'cuando',
  'donde', 'este', 'esta', 'estos', 'estas', 'hay', 'han', 'fue', 'son', 'es', 'lo', 'le',
  'les', 'me', 'mi', 'mis', 'te', 'tu', 'tus', 'si', 'no', 'ya', 'muy', 'todo', 'toda',
]);

export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function tokenize(value: string): string[] {
  return normalizeText(value)
    .split(/[^a-z0-9ñ]+/)
    .filter((token) => token.length >= 3 && !STOPWORDS.has(token));
}

/** FNV-1a de 32 bits. */
function fnv1a(token: string): number {
  let hash = 2166136261;
  for (let i = 0; i < token.length; i += 1) {
    hash ^= token.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

/** Embedding determinista (bag-of-words con signos), normalizado L2. */
export function hashEmbedding(text: string, dims: number = EMBEDDING_DIMS): number[] {
  const vector = new Array<number>(dims).fill(0);
  for (const token of tokenize(text)) {
    const hash = fnv1a(token);
    const slot = hash % dims;
    const sign = (hash >>> 8) & 1 ? 1 : -1;
    vector[slot] = (vector[slot] ?? 0) + sign;
    const mirror = (slot + 7) % dims;
    vector[mirror] = (vector[mirror] ?? 0) + sign * 0.5;
  }
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  if (norm === 0) return vector;
  return vector.map((value) => value / norm);
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  const length = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < length; i += 1) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/** Literal de vector para pgvector: `[0.1,0.2,...]`. */
export function embeddingLiteral(vector: readonly number[]): string {
  return `[${vector.map((value) => Number(value.toFixed(6))).join(',')}]`;
}

export interface TextChunk {
  page: number;
  index: number;
  content: string;
}

export interface ChunkOptions {
  maxChars?: number;
  overlapChars?: number;
}

/**
 * Trocea páginas de un documento en fragmentos con número de página.
 * Corta por palabras con solape para no partir ideas.
 */
export function chunkText(pages: readonly string[], options: ChunkOptions = {}): TextChunk[] {
  const maxChars = options.maxChars ?? 600;
  const overlapChars = options.overlapChars ?? 80;
  if (maxChars < 50) throw new RangeError('maxChars debe ser al menos 50');
  if (overlapChars < 0 || overlapChars >= maxChars) throw new RangeError('overlapChars inválido');
  const chunks: TextChunk[] = [];
  let index = 0;
  pages.forEach((page, pageIndex) => {
    const words = page.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    if (words.length === 0) return;
    let start = 0;
    while (start < words.length) {
      let end = start;
      let length = 0;
      while (end < words.length) {
        const nextLength = length + (length > 0 ? 1 : 0) + (words[end] as string).length;
        if (nextLength > maxChars && end > start) break;
        length = nextLength;
        end += 1;
      }
      chunks.push({ page: pageIndex + 1, index, content: words.slice(start, end).join(' ') });
      index += 1;
      if (end >= words.length) break;
      let backtrack = end;
      let overlap = 0;
      while (backtrack > start + 1 && overlap < overlapChars) {
        backtrack -= 1;
        overlap += (words[backtrack] as string).length + 1;
      }
      start = backtrack;
    }
  });
  return chunks;
}

export interface RankedChunk {
  id: string;
  score: number;
}

/** Ranking en memoria (tests y respaldo sin pgvector). */
export function rankChunks(
  query: string,
  chunks: ReadonlyArray<{ id: string; content: string; embedding?: readonly number[] }>,
  topK = 3,
  minScore: number = RAG_MIN_SCORE,
): RankedChunk[] {
  const queryEmbedding = hashEmbedding(query);
  return chunks
    .map((chunk) => ({
      id: chunk.id,
      score: cosineSimilarity(queryEmbedding, chunk.embedding ?? hashEmbedding(chunk.content)),
    }))
    .filter((item) => item.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}
