import {
  computeDeterministicIncidentPriority,
  type PriorityBand,
  type PriorityFactorBreakdown
} from '@orbitra/shared';

export interface DeterministicPriorityResult {
  score: number;
  band: PriorityBand;
  factors: PriorityFactorBreakdown;
}

/**
 * Deterministic Explainable Prioritization Service (FR-PRI-01..03, DEC-13).
 * Executes zero external AI calls; runs identically with AI_ENABLED=false.
 */
export function evaluateIncidentPriority(input: {
  maxHouseholdScore: number;
  householdCount: number;
  totalAffectedPeople: number;
  hasMedicalOrCritical: boolean;
  hasVulnerableHousehold: boolean;
}): DeterministicPriorityResult {
  return computeDeterministicIncidentPriority(input);
}

export function buildPriorityAuditMetadata(input: {
  isSimulated: boolean;
  suggestedScore: number;
  effectiveScore: number;
  priorityBand: PriorityBand;
  isOverride: boolean;
  overrideReasonCode?: string;
}): Record<string, unknown> {
  return {
    isSimulated: input.isSimulated,
    suggestedScore: input.suggestedScore,
    effectiveScore: input.effectiveScore,
    priorityBand: input.priorityBand,
    isOverride: input.isOverride,
    ...(input.overrideReasonCode ? { reasonCode: input.overrideReasonCode } : {})
  };
}
