import { randomUUID } from 'node:crypto';
import pino from 'pino';

/** Logger estructurado (JSON) con redacción de datos personales básicos. */
export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: undefined,
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: ['phone', 'phone_e164', 'email', '*.phone', '*.email', '*.phone_e164'],
    censor: '[redacted]',
  },
});

export function newRequestId(): string {
  return randomUUID();
}

export type LogContext = {
  requestId?: string;
  communityId?: string;
  actorId?: string;
};

/** Crea un logger hijo con el contexto mínimo de trazabilidad (Art. VIII). */
export function withRequestContext(component: string, context: LogContext = {}) {
  return logger.child({
    component,
    request_id: context.requestId ?? newRequestId(),
    community_id: context.communityId,
    actor_id: context.actorId,
  });
}
