import crypto from 'node:crypto';
import type { ErrorRequestHandler, NextFunction, Request, Response } from 'express';
import type { Logger } from 'pino';
import { ZodError } from 'zod';
import { ErrorEnvelopeSchema, isHttpStatusRetryable, STANDARD_ERROR_CODES } from '@orbitra/shared';
import { AppError } from '../lib/errors.js';
import type { RequestWithCorrelation } from './correlationId.js';

export function notFoundHandler(req: Request, res: Response): void {
  const correlationId = (req as RequestWithCorrelation).correlationId ?? crypto.randomUUID();
  const payload = ErrorEnvelopeSchema.parse({
    error: {
      code: STANDARD_ERROR_CODES.NOT_FOUND,
      message: 'Requested API resource was not found.',
      correlationId,
      retryable: false
    }
  });
  res.status(404).json(payload);
}

export function createErrorHandler(logger: Logger): ErrorRequestHandler {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const correlationId = (req as RequestWithCorrelation).correlationId ?? crypto.randomUUID();

    if (err instanceof AppError) {
      const payload = ErrorEnvelopeSchema.parse({
        error: {
          code: err.code,
          message: err.message,
          correlationId,
          retryable: err.retryable,
          ...(err.fieldErrors ? { fieldErrors: err.fieldErrors } : {}),
          ...(err.conflictDetails ? { conflictDetails: err.conflictDetails } : {})
        }
      });
      res.status(err.statusCode).json(payload);
      return;
    }

    if (err instanceof ZodError) {
      const payload = ErrorEnvelopeSchema.parse({
        error: {
          code: STANDARD_ERROR_CODES.VALIDATION_ERROR,
          message: 'Request validation failed.',
          correlationId,
          retryable: false,
          fieldErrors: err.issues.map((issue) => ({
            field: issue.path.join('.') || 'body',
            message: issue.message
          }))
        }
      });
      res.status(422).json(payload);
      return;
    }

    const bodyParserErr = err as { status?: number; statusCode?: number; type?: string };
    if (bodyParserErr?.type === 'entity.too.large' || bodyParserErr?.status === 413) {
      const payload = ErrorEnvelopeSchema.parse({
        error: {
          code: STANDARD_ERROR_CODES.PAYLOAD_TOO_LARGE,
          message: 'JSON request body exceeds the strict 64 KB (65536 bytes) maximum limit.',
          correlationId,
          retryable: false
        }
      });
      res.status(413).json(payload);
      return;
    }

    if (bodyParserErr?.type === 'entity.parse.failed' || bodyParserErr?.status === 400) {
      const payload = ErrorEnvelopeSchema.parse({
        error: {
          code: STANDARD_ERROR_CODES.BAD_REQUEST,
          message: 'Malformed JSON request body.',
          correlationId,
          retryable: false
        }
      });
      res.status(400).json(payload);
      return;
    }

    logger.error(
      { correlationId, route: req.path, method: req.method, errorName: err instanceof Error ? err.name : 'UnknownError' },
      'Unhandled API error'
    );

    const status = 500;
    const payload = ErrorEnvelopeSchema.parse({
      error: {
        code: STANDARD_ERROR_CODES.INTERNAL_ERROR,
        message: 'An unexpected internal error occurred.',
        correlationId,
        retryable: isHttpStatusRetryable(status)
      }
    });
    res.status(status).json(payload);
  };
}
