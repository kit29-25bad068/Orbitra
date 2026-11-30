import { z } from 'zod';

/**
 * Approved Five Primary Roles (DEC-10).
 * No 6th primary role may be introduced without Project Owner approval.
 */
export const PRIMARY_ROLES = [
  'CITIZEN',
  'VOLUNTEER',
  'COORDINATOR',
  'FIELD_RESPONDER',
  'ADMINISTRATOR'
] as const;

export const PrimaryRoleSchema = z.enum(PRIMARY_ROLES);
export type PrimaryRole = z.infer<typeof PrimaryRoleSchema>;

/**
 * Approved Content Tiers & Provenance (Phase 1 Correction H, DEC-07, DEC-13).
 */
export const CONTENT_TIERS = [
  'OFFICIAL_ORIGINAL',
  'REVIEWED_SIMPLIFIED',
  'TRANSLATED',
  'AI_ASSISTED'
] as const;

export const ContentTierSchema = z.enum(CONTENT_TIERS);
export type ContentTier = z.infer<typeof ContentTierSchema>;

export const MAX_JSON_BODY_BYTES = 65_536; // Strict 64 KB cap (DEC-02, API-F04)
