import { z } from 'zod';
import { MAX_JSON_BODY_BYTES, SUPPORTED_LOCALES } from '@orbitra/shared';

const BooleanFlagWithDefaultFalse = z
  .enum(['true', 'false'])
  .default('false')
  .transform((val) => val === 'true');

export const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    HOST: z.string().min(1).default('127.0.0.1'),
    APP_ORIGIN: z.string().url().default('http://localhost:5173'),
    ALLOWED_ORIGINS: z.string().optional(),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    DATABASE_URL: z.string().min(1).optional(),
    SESSION_SECRET: z.string().min(32).optional(),
    GUEST_TOKEN_HMAC_KEY: z.string().min(32).optional(),
    AI_ENABLED: BooleanFlagWithDefaultFalse,
    SMS_ENABLED: BooleanFlagWithDefaultFalse,
    EXTERNAL_ALERT_AUTO_PUBLISH: BooleanFlagWithDefaultFalse,
    COOKIE_SECURE: z
      .enum(['true', 'false'])
      .optional()
      .transform((val) => (val === undefined ? undefined : val === 'true')),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).optional(),
    TRUST_PROXY_CIDRS: z.string().optional(),
    JSON_BODY_LIMIT_BYTES: z.coerce.number().int().positive().max(MAX_JSON_BODY_BYTES).default(MAX_JSON_BODY_BYTES),
    IDEMPOTENCY_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(48),
    DEFAULT_LOCALE: z.enum(SUPPORTED_LOCALES).default('ta')
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'test') {
      if (!env.DATABASE_URL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['DATABASE_URL'],
          message: 'DATABASE_URL is required outside test mode.'
        });
      }
      if (!env.SESSION_SECRET) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['SESSION_SECRET'],
          message: 'SESSION_SECRET (>= 32 chars) is required outside test mode.'
        });
      }
      if (!env.GUEST_TOKEN_HMAC_KEY) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['GUEST_TOKEN_HMAC_KEY'],
          message: 'GUEST_TOKEN_HMAC_KEY (>= 32 chars) is required outside test mode.'
        });
      }
    }
    // DEC-06 / DEC-11 / DEC-13 hard MVP safety guardrails
    if (env.EXTERNAL_ALERT_AUTO_PUBLISH) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['EXTERNAL_ALERT_AUTO_PUBLISH'],
        message: 'EXTERNAL_ALERT_AUTO_PUBLISH=true violates DEC-06 two-person external alert authorization.'
      });
    }
    if (env.SMS_ENABLED) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['SMS_ENABLED'],
        message: 'SMS_ENABLED=true is prohibited in MVP until TRAI DLT verification completes (DEC-11).'
      });
    }
  });

export type AppConfig = z.infer<typeof EnvSchema>;

export function loadConfig(rawEnv: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join('.') || 'env'}: ${i.message}`)
      .join('; ');
    throw new Error(`ORBITRA configuration validation failed: ${details}`);
  }
  return parsed.data;
}
