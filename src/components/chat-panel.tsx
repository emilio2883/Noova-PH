'use client';

import { useEffect, useRef, useState } from 'react';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface ChatResponse {
  reply?: string;
  conversation_id?: string;
  pending_approvals?: Array<{ actionId: string; summary: string }>;
  handoff?: boolean;
  degraded?: boolean;
  error?: { message?: string };
}

export interface ChatPanelProps {
  communityId: string;
  variant: 'resident' | 'admin';
}

const SUGGESTIONS: Record<'resident' | 'admin', string[]> = {
  resident: ['¿Cuánto debo?', 'Quiero pagar', '¿Cómo reservo el salón?', 'Tengo una fuga de agua'],
  admin: ['¿Quién debe más?', 'Resumen del mes', 'Redacta un comunicado sobre el corte de agua del jueves'],
};

/**
 * Chat del asistente (PWA residente / copiloto admin, T053–T054). Envía el
 * mensaje a `/api/chat` y muestra carga, error, handoff y aprobaciones.
 */
export function ChatPanel({ communityId, variant }: ChatPanelProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [handoff, setHandoff] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages, loading]);

  async function send(rawText?: string) {
    const text = (rawText ?? input).trim();
    if (text.length === 0 || loading) return;
    setError(null);
    setMessages((prev) => [...prev, { role: 'user', content: text }]);
    setInput('');
    setLoading(true);
    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          community_id: communityId,
          message: text,
          conversation_id: conversationId,
        }),
      });
      const data = (await response.json().catch(() => null)) as ChatResponse | null;
      if (!response.ok || !data?.reply) {
        setError(data?.error?.message ?? 'No se pudo obtener respuesta del asistente. Intenta de nuevo.');
        return;
      }
      if (data.conversation_id) setConversationId(data.conversation_id);
      if (data.handoff) setHandoff(true);
      if (Array.isArray(data.pending_approvals)) setPendingCount(data.pending_approvals.length);
      setMessages((prev) => [...prev, { role: 'assistant', content: data.reply as string }]);
    } catch {
      setError('Sin conexión con el asistente. Revisa tu red e intenta de nuevo.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="rounded-lg border border-line bg-surface/50" data-testid="chat-panel" data-variant={variant}>
      <div
        ref={listRef}
        className="max-h-96 space-y-3 overflow-y-auto px-4 py-3"
        data-testid="chat-messages"
        aria-live="polite"
      >
        {messages.length === 0 ? (
          <p className="text-sm text-muted">
            {variant === 'admin'
              ? 'Pídeme consultar la mora, resumir el mes, redactar un comunicado o cargar una factura como gasto. Yo propongo; tú apruebas.'
              : 'Hola, soy Noova. Pregúntame por tu saldo, pagos, reservas, el reglamento o para reportar un problema.'}
          </p>
        ) : (
          messages.map((message, index) => (
            <div
              key={`${index}-${message.role}`}
              data-testid={message.role === 'assistant' ? 'chat-reply' : 'chat-user'}
              className={
                message.role === 'assistant'
                  ? 'rounded-md border border-line bg-surface px-3 py-2'
                  : 'rounded-md bg-primary/10 px-3 py-2'
              }
            >
              <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted">
                {message.role === 'assistant' ? 'Noova' : 'Tú'}
              </p>
              <p className="mt-1 whitespace-pre-wrap text-sm text-foreground">{message.content}</p>
            </div>
          ))
        )}
        {loading ? (
          <p className="text-xs text-muted" data-testid="chat-loading">
            Noova está escribiendo…
          </p>
        ) : null}
      </div>
      {handoff ? (
        <p className="px-4 pb-1 text-xs text-warn" data-testid="chat-handoff">
          Tu conversación quedó marcada para atención humana; administración recibió el resumen.
        </p>
      ) : null}
      {pendingCount > 0 ? (
        <p className="px-4 pb-1 text-xs text-primary" data-testid="chat-pending">
          Propuesta registrada: pendiente de aprobación por un administrador.
        </p>
      ) : null}
      {error ? (
        <p className="px-4 pb-1 text-xs text-coral" data-testid="chat-error" role="alert">
          {error}
        </p>
      ) : null}
      {messages.length === 0 ? (
        <div className="flex flex-wrap gap-2 px-4 pb-2">
          {SUGGESTIONS[variant].map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              onClick={() => void send(suggestion)}
              className="rounded-full border border-line px-2.5 py-1 text-xs text-muted hover:border-primary/60 hover:text-foreground"
            >
              {suggestion}
            </button>
          ))}
        </div>
      ) : null}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
        className="flex gap-2 border-t border-line px-3 py-2"
      >
        <label className="sr-only" htmlFor={`chat-input-${variant}`}>
          Mensaje
        </label>
        <input
          id={`chat-input-${variant}`}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder={variant === 'admin' ? 'Ej.: ¿Quién debe más?' : 'Escribe tu mensaje…'}
          data-testid="chat-input"
          maxLength={2000}
          className="flex-1 rounded-md border border-line bg-surface px-2.5 py-1.5 text-sm text-foreground"
        />
        <button
          type="submit"
          disabled={loading || input.trim().length === 0}
          data-testid="chat-send"
          className="rounded-md bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground disabled:opacity-50"
        >
          {loading ? '…' : 'Enviar'}
        </button>
      </form>
    </div>
  );
}
