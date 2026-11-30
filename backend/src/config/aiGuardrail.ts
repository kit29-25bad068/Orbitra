import type { AppConfig } from './env.js';

/**
 * DEC-13 / ADR-08 AI Isolation Guardrail:
 * - AI_ENABLED defaults strictly to false across Dev, Test, Staging, and MVP Production.
 * - Core life-safety workflows MUST execute 100% deterministically without AI calls.
 * - No PII (phone, contact, address, exact GPS, household notes) may cross any AI boundary.
 */
export const FORBIDDEN_AI_PII_FIELDS = [
  'phone',
  'contactPhone',
  'contactName',
  'addressText',
  'landmarkText',
  'locationPoint',
  'gpsLat',
  'gpsLng',
  'notes',
  'trackingSecret'
] as const;

export interface AiInvocationContext {
  purpose: string;
  payloadKeys: string[];
  humanReviewRequired: boolean;
}

export function assertAiGuardrail(config: Pick<AppConfig, 'AI_ENABLED'>, ctx?: AiInvocationContext): void {
  if (!config.AI_ENABLED) {
    throw new Error('AI_DISABLED_BY_DEFAULT: AI processing is disabled per DEC-13 (AI_ENABLED=false).');
  }
  if (!ctx) return;
  if (!ctx.humanReviewRequired) {
    throw new Error('AI_OVERSIGHT_REQUIRED: AI outputs require human review before publication (DEC-13).');
  }
  const forbidden = new Set<string>(FORBIDDEN_AI_PII_FIELDS);
  for (const key of ctx.payloadKeys) {
    if (forbidden.has(key)) {
      throw new Error(`AI_ZERO_PII_VIOLATION: Forbidden PII field "${key}" cannot cross AI boundary.`);
    }
  }
}
