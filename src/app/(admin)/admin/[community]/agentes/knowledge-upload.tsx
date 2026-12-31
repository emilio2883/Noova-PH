'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/** Ingesta de documentos de la PH para el RAG del asistente (T051/T054). */
export function KnowledgeUpload({ communityId }: { communityId: string }) {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [version, setVersion] = useState('1');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch(`/api/communities/${communityId}/knowledge`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title, version, text }),
      });
      const data = (await response.json().catch(() => null)) as
        | { chunk_count?: number; page_count?: number; error?: { message?: string } }
        | null;
      if (!response.ok) {
        setError(data?.error?.message ?? 'No se pudo ingestar el documento.');
        return;
      }
      setMessage(
        `Documento ingestado: ${String(data?.chunk_count ?? 0)} fragmentos en ${String(data?.page_count ?? 1)} página(s).`,
      );
      setTitle('');
      setVersion('1');
      setText('');
      router.refresh();
    } catch {
      setError('Error de red al cargar el documento.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-3 space-y-2" data-testid="knowledge-form">
      <div className="flex flex-wrap gap-2">
        <div className="flex-1">
          <label htmlFor="knowledge-title" className="block text-xs uppercase tracking-wide text-muted">
            Título
          </label>
          <input
            id="knowledge-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Reglamento de Copropiedad"
            data-testid="knowledge-title"
            className="mt-1 w-full rounded-md border border-line bg-surface px-2.5 py-1.5 text-sm text-foreground"
          />
        </div>
        <div className="w-24">
          <label htmlFor="knowledge-version" className="block text-xs uppercase tracking-wide text-muted">
            Versión
          </label>
          <input
            id="knowledge-version"
            value={version}
            onChange={(event) => setVersion(event.target.value)}
            data-testid="knowledge-version"
            className="mt-1 w-full rounded-md border border-line bg-surface px-2.5 py-1.5 text-sm text-foreground"
          />
        </div>
      </div>
      <div>
        <label htmlFor="knowledge-text" className="block text-xs uppercase tracking-wide text-muted">
          Texto (usa `---` en una línea para separar páginas)
        </label>
        <textarea
          id="knowledge-text"
          value={text}
          onChange={(event) => setText(event.target.value)}
          rows={5}
          placeholder="Artículo 12. Las reservas del salón de eventos..."
          data-testid="knowledge-text"
          className="mt-1 w-full rounded-md border border-line bg-surface px-2.5 py-1.5 text-sm text-foreground"
        />
      </div>
      {error ? (
        <p className="text-xs text-coral" data-testid="knowledge-error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? (
        <p className="text-xs text-mint" data-testid="knowledge-message">
          {message}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={busy}
        data-testid="knowledge-submit"
        className="rounded-md bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground disabled:opacity-50"
      >
        {busy ? 'Ingestando…' : 'Cargar documento'}
      </button>
    </form>
  );
}
