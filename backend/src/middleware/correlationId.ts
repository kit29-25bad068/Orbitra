import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';

const UuidSchema = z.string().uuid();

export interface RequestWithCorrelation extends Request {
  correlationId?: string;
}

export function correlationIdMiddleware(
  req: RequestWithCorrelation,
  res: Response,
  next: NextFunction
): void {
  const incoming = req.header('X-Correlation-Id');
  const parsed = UuidSchema.safeParse(incoming);
  const correlationId = parsed.success ? parsed.data : crypto.randomUUID();
  req.correlationId = correlationId;
  res.setHeader('X-Correlation-Id', correlationId);
  next();
}
