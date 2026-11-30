import type { NextFunction, Request, Response } from 'express';
import type { Logger } from 'pino';
import type { RequestWithCorrelation } from './correlationId.js';

export function createRequestLoggerMiddleware(logger: Logger) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const startMs = Date.now();
    res.on('finish', () => {
      const corrReq = req as RequestWithCorrelation;
      logger.info(
        {
          correlationId: corrReq.correlationId,
          method: req.method,
          route: req.path,
          statusCode: res.statusCode,
          durationMs: Date.now() - startMs,
          req: {
            headers: req.headers
          }
        },
        'HTTP request completed'
      );
    });
    next();
  };
}
