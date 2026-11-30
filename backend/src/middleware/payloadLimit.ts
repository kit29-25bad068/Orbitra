import express, { type RequestHandler } from 'express';
import { MAX_JSON_BODY_BYTES } from '@orbitra/shared';

/**
 * Enforces strict 64 KB JSON body size cap (DEC-02, API-F04).
 * Requests larger than `limitBytes` fail cleanly in errorHandler as 413 PAYLOAD_TOO_LARGE.
 */
export function createStrictJsonParser(limitBytes = MAX_JSON_BODY_BYTES): RequestHandler {
  return express.json({
    limit: limitBytes,
    strict: true
  });
}
