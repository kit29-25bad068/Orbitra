import pino, { type DestinationStream, type Logger, type LoggerOptions } from 'pino';

/**
 * Strict PII & Secret Redaction Paths (08_SECURITY_AND_PRIVACY.md, 05_API_SPECIFICATION.md §1.6).
 * Prevents phone, address, medical notes, session cookies, CSRF tokens, tracking secrets,
 * and sealed replay ciphertexts/keys from ever appearing in structured logs.
 */
export const PINO_REDACTION_PATHS = [
  'phone',
  'email',
  'contact',
  'contactPhone',
  'contactName',
  'address',
  'addressText',
  'landmarkText',
  'notes',
  'medical',
  'password',
  'newPassword',
  'passwordHash',
  'resetToken',
  'trackingSecret',
  'newTrackingSecret',
  'csrfToken',
  'cookie',
  'sealKey',
  'replaySealKey',
  'ivB64u',
  'tagB64u',
  'ciphertextB64u',
  '*.phone',
  '*.email',
  '*.contact',
  '*.contactPhone',
  '*.contactName',
  '*.address',
  '*.addressText',
  '*.notes',
  '*.medical',
  '*.password',
  '*.newPassword',
  '*.passwordHash',
  '*.resetToken',
  '*.trackingSecret',
  '*.newTrackingSecret',
  '*.csrfToken',
  '*.ivB64u',
  '*.tagB64u',
  '*.ciphertextB64u',
  'req.headers.cookie',
  'req.headers.authorization',
  'req.headers["x-idempotency-seal-key"]',
  'req.headers["x-csrf-token"]',
  'req.headers["x-reference-code"]',
  'res.headers["set-cookie"]'
];

export interface CreateLoggerOptions {
  level?: string;
  destination?: DestinationStream;
}

export function createLogger(opts: CreateLoggerOptions = {}): Logger {
  const pinoOpts: LoggerOptions = {
    level: opts.level ?? 'info',
    redact: {
      paths: PINO_REDACTION_PATHS,
      censor: '[REDACTED]'
    },
    base: {
      service: 'orbitra-api'
    },
    timestamp: pino.stdTimeFunctions.isoTime
  };
  return opts.destination ? pino(pinoOpts, opts.destination) : pino(pinoOpts);
}
