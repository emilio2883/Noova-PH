import type { SupabaseClient } from '@supabase/supabase-js';
import { DomainValidationError } from '@/lib/errors';
import {
  RAG_MIN_SCORE,
  chunkText,
  embeddingLiteral,
  hashEmbedding,
} from '@/modules/agents/rag';

export interface IngestKnowledgeInput {
  communityId: string;
  title: string;
  version?: string | null;
  text: string;
  createdByPersonId?: string | null;
}

export interface IngestKnowledgeResult {
  documentId: string;
  chunkCount: number;
  pageCount: number;
}

/** Separa el texto en páginas (`---` en su propia línea o salto de formulario). */
export function splitKnowledgePages(text: string): string[] {
  const pages = text
    .split(/\n\s*---\s*\n|\f/)
    .map((page) => page.trim())
    .filter((page) => page.length > 0);
  return pages.length > 0 ? pages : [text.trim()];
}

/**
 * Ingesta un documento de la PH: trocea por páginas, calcula el embedding
 * determinista de cada fragmento y lo guarda en `knowledge_chunks` (pgvector).
 * Si ya existe (título + versión) reemplaza sus fragmentos (FR-046, T051).
 */
export async function ingestKnowledgeDocument(
  service: SupabaseClient,
  input: IngestKnowledgeInput,
): Promise<IngestKnowledgeResult> {
  const title = input.title.trim();
  const version = (input.version ?? '').trim() || '1';
  if (title.length < 2) throw new DomainValidationError('title', 'El título del documento es obligatorio');
  if (title.length > 140) throw new DomainValidationError('title', 'El título es demasiado largo');
  if (version.length > 40) throw new DomainValidationError('version', 'La versión es demasiado larga');
  const text = input.text.trim();
  if (text.length < 20) throw new DomainValidationError('text', 'El documento es demasiado corto');
  if (text.length > 200_000) throw new DomainValidationError('text', 'El documento supera el máximo permitido');

  const pages = splitKnowledgePages(text);
  const chunks = chunkText(pages, { maxChars: 600, overlapChars: 80 });
  if (chunks.length === 0) {
    throw new DomainValidationError('text', 'No se pudo dividir el documento en fragmentos');
  }

  const existing = await service
    .from('knowledge_documents')
    .select('id')
    .eq('community_id', input.communityId)
    .eq('title', title)
    .eq('version', version)
    .maybeSingle();

  let documentId: string;
  if (existing.data) {
    documentId = (existing.data as { id: string }).id;
    const removed = await service
      .from('knowledge_chunks')
      .delete()
      .eq('document_id', documentId)
      .eq('community_id', input.communityId);
    if (removed.error) throw new Error(removed.error.message);
    const updated = await service
      .from('knowledge_documents')
      .update({ page_count: pages.length })
      .eq('id', documentId)
      .eq('community_id', input.communityId);
    if (updated.error) throw new Error(updated.error.message);
  } else {
    const inserted = await service
      .from('knowledge_documents')
      .insert({
        community_id: input.communityId,
        title,
        version,
        page_count: pages.length,
        created_by_person_id: input.createdByPersonId ?? null,
      })
      .select('id')
      .single();
    if (inserted.error) throw new Error(inserted.error.message);
    documentId = (inserted.data as { id: string }).id;
  }

  const rows = chunks.map((chunk) => ({
    community_id: input.communityId,
    document_id: documentId,
    page: chunk.page,
    chunk_index: chunk.index,
    content: chunk.content,
    embedding: embeddingLiteral(hashEmbedding(chunk.content)),
  }));
  const insertedChunks = await service.from('knowledge_chunks').insert(rows);
  if (insertedChunks.error) throw new Error(insertedChunks.error.message);

  return { documentId, chunkCount: rows.length, pageCount: pages.length };
}

export interface KnowledgeCitation {
  chunkId: string;
  documentId: string;
  title: string;
  version: string;
  page: number;
  quote: string;
  score: number;
}

interface SearchRow {
  id: string;
  document_id: string;
  document_title: string;
  version: string;
  page: number;
  content: string;
  distance: number | string;
}

/** Búsqueda semántica filtrada por community_id vía RPC `search_knowledge_chunks`. */
export async function searchKnowledge(
  service: SupabaseClient,
  communityId: string,
  query: string,
  limit = 3,
): Promise<KnowledgeCitation[]> {
  const embedding = embeddingLiteral(hashEmbedding(query));
  const { data, error } = await service.rpc('search_knowledge_chunks', {
    p_community_id: communityId,
    p_embedding: embedding,
    p_limit: Math.max(1, Math.min(limit, 10)),
  });
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as unknown as SearchRow[];
  return rows
    .map((row) => ({
      chunkId: row.id,
      documentId: row.document_id,
      title: row.document_title,
      version: row.version,
      page: Number(row.page),
      quote: row.content,
      score: Math.max(0, 1 - Number(row.distance)),
    }))
    .filter((citation) => citation.score >= RAG_MIN_SCORE);
}
