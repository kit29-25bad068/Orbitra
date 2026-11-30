import { ErrorEnvelopeSchema, type ErrorEnvelope } from '@orbitra/shared';

export const API_BASE_URL =
  (import.meta as unknown as { env?: { VITE_API_BASE_URL?: string } }).env?.VITE_API_BASE_URL ??
  '/api/v1';

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;
  readonly correlationId: string | undefined;

  constructor(params: {
    status: number;
    code: string;
    message: string;
    retryable: boolean;
    correlationId?: string | undefined;
  }) {
    super(params.message);
    this.name = 'ApiRequestError';
    this.status = params.status;
    this.code = params.code;
    this.retryable = params.retryable;
    this.correlationId = params.correlationId;
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  csrfToken?: string | null;
  headers?: Record<string, string>;
}

let inMemoryClientDeviceToken: string | null = null;

export function getClientDeviceToken(): string {
  if (!inMemoryClientDeviceToken) {
    inMemoryClientDeviceToken =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `dev-${Math.random().toString(36).slice(2)}`;
  }
  return inMemoryClientDeviceToken;
}

export async function apiRequest<T>(path: string, opts: ApiRequestOptions = {}): Promise<T> {
  const method = opts.method ?? 'GET';
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (opts.csrfToken && method !== 'GET') {
    headers['X-CSRF-Token'] = opts.csrfToken;
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    credentials: 'include',
    cache: 'no-store',
    headers,
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {})
  });

  if (response.status === 204) {
    return undefined as T;
  }

  let parsedBody: unknown = null;
  try {
    parsedBody = await response.json();
  } catch {
    parsedBody = null;
  }

  if (!response.ok) {
    const envParsed = ErrorEnvelopeSchema.safeParse(parsedBody);
    if (envParsed.success) {
      const err: ErrorEnvelope['error'] = envParsed.data.error;
      throw new ApiRequestError({
        status: response.status,
        code: err.code,
        message: err.message,
        retryable: err.retryable,
        correlationId: err.correlationId
      });
    }
    throw new ApiRequestError({
      status: response.status,
      code: 'HTTP_ERROR',
      message: `Request failed with status ${response.status}`,
      retryable: response.status >= 500 || response.status === 429
    });
  }

  return parsedBody as T;
}
