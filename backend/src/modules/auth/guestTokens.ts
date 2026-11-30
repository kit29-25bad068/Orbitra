import crypto from 'node:crypto';

const REFERENCE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/**
 * Phase 3 Guest Token Cryptographic Primitives (04_RBAC_PERMISSION_MATRIX.md §2.1, DB-13):
 * - 192-bit CSPRNG tracking secret issued once on commit
 * - HMAC-SHA256 digest stored server-side (zero plaintext storage)
 * - Non-sequential ORB-<REGION>-<8-ALPHANUM> Reference Code
 */
export function generateGuestTrackingSecret(): string {
  return crypto.randomBytes(24).toString('base64url');
}

export function hashGuestTrackingSecret(trackingSecret: string, hmacKey: string): string {
  return crypto.createHmac('sha256', hmacKey).update(trackingSecret, 'utf8').digest('hex');
}

export function verifyGuestTrackingSecret(
  trackingSecret: string,
  storedHashHex: string,
  hmacKey: string
): boolean {
  const computed = hashGuestTrackingSecret(trackingSecret, hmacKey);
  if (computed.length !== storedHashHex.length) return false;
  const bufA = Buffer.from(computed, 'hex');
  const bufB = Buffer.from(storedHashHex, 'hex');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export function generateGuestReferenceCode(regionCode: string): string {
  const cleanRegion = regionCode
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6) || 'ORB';
  const bytes = crypto.randomBytes(8);
  let suffix = '';
  for (let i = 0; i < 8; i += 1) {
    suffix += REFERENCE_ALPHABET[bytes[i]! % REFERENCE_ALPHABET.length];
  }
  return `ORB-${cleanRegion}-${suffix}`;
}
