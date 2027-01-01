/**
 * Web Push (VAPID) — FR-040. Sin claves VAPID el envío queda `skipped` y la
 * notificación se registra igual (SC-007: todo envío tiene estado terminal).
 */
export interface PushPayload {
  title: string;
  body: string;
  url: string;
}

export function buildPushPayload(title: string, body: string, url = '/'): string {
  const payload: PushPayload = {
    title: title.trim().slice(0, 120),
    body: body.trim().slice(0, 240),
    url: url.startsWith('/') ? url : '/',
  };
  return JSON.stringify(payload);
}

export interface PushSubscriptionRecord {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushSendResult {
  status: 'sent' | 'skipped' | 'failed';
  error?: string;
}

export interface PushSender {
  configured: boolean;
  send(subscription: PushSubscriptionRecord, payload: string): Promise<PushSendResult>;
}

export interface WebPushEnv {
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
}

export interface WebPushDeps {
  /** Inyectable en tests: reemplaza la llamada real a la librería web-push. */
  sendNotification?: (subscription: PushSubscriptionRecord, payload: string) => Promise<void>;
}

export function createWebPushSender(env: WebPushEnv, deps: WebPushDeps = {}): PushSender {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  const subject = env.VAPID_SUBJECT?.trim() || 'mailto:soporte@noova.ph';
  if (!publicKey || !privateKey) {
    return {
      configured: false,
      async send() {
        return { status: 'skipped', error: 'Web push no configurado (VAPID)' };
      },
    };
  }
  return {
    configured: true,
    async send(subscription, payload) {
      try {
        if (deps.sendNotification) {
          await deps.sendNotification(subscription, payload);
          return { status: 'sent' };
        }
        const webpush = await import('web-push');
        webpush.setVapidDetails(subject, publicKey, privateKey);
        await webpush.sendNotification(
          { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
          payload,
        );
        return { status: 'sent' };
      } catch (error) {
        return {
          status: 'failed',
          error: error instanceof Error ? error.message.slice(0, 200) : 'Error de envío push',
        };
      }
    },
  };
}
