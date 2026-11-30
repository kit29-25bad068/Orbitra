import crypto from 'node:crypto';
import argon2 from 'argon2';

/**
 * Argon2id Password Hashing Standard (08_SECURITY_AND_PRIVACY.md §2):
 * memory >= 64 MiB (65536 KiB), iterations >= 3, parallelism = 1.
 */
export async function hashPasswordArgon2id(plaintext: string): Promise<string> {
  return argon2.hash(plaintext, {
    type: argon2.argon2id,
    memoryCost: 65_536,
    timeCost: 3,
    parallelism: 1
  });
}

export async function verifyPasswordArgon2id(hash: string, plaintext: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plaintext);
  } catch {
    return false;
  }
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function generateOpaqueToken256(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function deriveSessionCsrfToken(sessionSecret: string, rawSessionToken: string): string {
  return crypto
    .createHmac('sha256', sessionSecret)
    .update(`orb_csrf:${rawSessionToken}`, 'utf8')
    .digest('base64url');
}

export function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}
