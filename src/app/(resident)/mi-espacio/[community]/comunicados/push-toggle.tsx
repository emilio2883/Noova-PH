'use client';

import { useState } from 'react';

const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? '';

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const normalized = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(normalized);
  const output = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) output[index] = raw.charCodeAt(index);
  return output;
}

/**
 * Activa las notificaciones Web Push del navegador (FR-040) — requiere VAPID
 * público en build y permiso del usuario. Sin VAPID muestra un aviso.
 */
export function PushToggle({ communityId }: { communityId: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const configured = VAPID_PUBLIC_KEY.length > 0;

  async function enable() {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      if (typeof Notification === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
        setError('Tu navegador no soporta notificaciones push.');
        return;
      }
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setError('Permiso de notificaciones denegado.');
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY) as unknown as BufferSource,
      });
      const json = subscription.toJSON();
      const response = await fetch('/api/push/subscriptions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          community_id: communityId,
          endpoint: subscription.endpoint,
          keys: json.keys ?? {},
        }),
      });
      const data = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!response.ok) {
        setError(data?.error?.message ?? 'No se pudo registrar la suscripción');
        return;
      }
      setMessage('Notificaciones push activadas en este dispositivo.');
    } catch {
      setError('No se pudieron activar las notificaciones push.');
    } finally {
      setBusy(false);
    }
  }

  if (!configured) {
    return (
      <p className="mt-2 text-xs text-muted" data-testid="push-unconfigured">
        Las notificaciones push del navegador no están configuradas en este entorno (VAPID).
      </p>
    );
  }

  return (
    <div className="mt-3">
      <button
        type="button"
        disabled={busy}
        onClick={() => void enable()}
        data-testid="push-enable-button"
        className="rounded-md border border-line px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-primary/10 disabled:opacity-50"
      >
        {busy ? 'Activando…' : 'Activar notificaciones push'}
      </button>
      {message ? (
        <p className="mt-1 text-xs text-mint" data-testid="push-message">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="mt-1 text-xs text-coral" data-testid="push-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
