import type { AlertCreateRequest, AlertSourceType } from '@orbitra/shared';

export interface AlertSourceCandidate {
  externalReferenceId: string;
  sourceCode: string;
  sourceType: AlertSourceType;
  draftPayload: AlertCreateRequest;
  isVerifiedPolicyApproved: boolean;
  /** Enforces DEC-06 / DB-F03: external feeds NEVER auto-publish. */
  autoPublishAllowed: false;
}

export interface AlertSourceAdapter {
  readonly code: string;
  readonly sourceType: AlertSourceType;
  fetchCandidateDrafts(params: {
    regionId: string;
    isSimulated: boolean;
  }): Promise<AlertSourceCandidate[]>;
}

/**
 * Deterministic Mock/Simulated CAP Feed Adapter for MVP exercises & draft intake validation.
 * Zero outbound government/SACHET network calls; all outputs enter strictly as DRAFT (`autoPublishAllowed: false`).
 */
export function createMockCapAlertSourceAdapter(): AlertSourceAdapter {
  return {
    code: 'EXTERNAL_CAP_MOCK',
    sourceType: 'EXTERNAL_FEED',
    async fetchCandidateDrafts({ regionId, isSimulated }) {
      return [
        {
          externalReferenceId: `CAP-MOCK-${regionId.slice(0, 8)}`,
          sourceCode: 'EXTERNAL_CAP_MOCK',
          sourceType: isSimulated ? 'SIMULATED' : 'EXTERNAL_FEED',
          isVerifiedPolicyApproved: false,
          autoPublishAllowed: false,
          draftPayload: {
            regionId,
            hazardCategory: 'HEAVY_RAIN',
            severity: 'WATCH',
            officialTitle: isSimulated
              ? '[SIMULATED] Coastal Monsoon Watch Drill'
              : 'Heavy Rain Advisory Candidate (Requires Verification)',
            officialBody:
              'Deterministic CAP adapter candidate draft requiring regional coordinator validation, peer review, and independent authorization prior to publication.',
            sourceLanguage: 'en',
            isSimulated
          }
        }
      ];
    }
  };
}
