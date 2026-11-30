import crypto from 'node:crypto';
import {
  buildCanonicalSealedAadString,
  SealedIdempotencyEnvelopeSchema,
  SealKeyHeaderSchema,
  STANDARD_ERROR_CODES,
  type CanonicalAadInput,
  type SealedIdempotencyEnvelope
} from '@orbitra/shared';
import { AppError } from '../../lib/errors.js';

const SEAL_KEY_BYTES = 32;
const GCM_IV_BYTES = 12;
const GCM_TAG_BYTES = 16;

export function decodeAndValidateSealKey(rawHeader: string): Buffer {
  const parsed = SealKeyHeaderSchema.safeParse(rawHeader);
  if (!parsed.success) {
    throw AppError.badRequest(
      'X-Idempotency-Seal-Key must be an unpadded 43-character base64url string encoding 32 bytes.',
      STANDARD_ERROR_CODES.INVALID_SEAL_KEY
    );
  }
  const keyBuf = Buffer.from(parsed.data, 'base64url');
  if (keyBuf.length !== SEAL_KEY_BYTES) {
    keyBuf.fill(0);
    throw AppError.badRequest(
      'X-Idempotency-Seal-Key decoded length must be strictly 32 bytes (256 bits).',
      STANDARD_ERROR_CODES.INVALID_SEAL_KEY
    );
  }
  return keyBuf;
}

export function deriveCanonicalAadBytesAndHash(input: CanonicalAadInput): {
  aadString: string;
  aadBytes: Buffer;
  aadBindingHash: string;
} {
  const aadString = buildCanonicalSealedAadString(input);
  const aadBytes = Buffer.from(aadString, 'utf8');
  const aadBindingHash = crypto.createHash('sha256').update(aadBytes).digest('hex');
  return { aadString, aadBytes, aadBindingHash };
}

/**
 * Encrypts sensitive distress receipt payload in memory using AES-256-GCM + canonical AAD
 * (Blockers 3 & 5). Zeroizes key buffer immediately in finally block.
 */
export function sealIdempotentResponse<T>(
  sealKeyHeader: string,
  payload: T,
  aadInput: CanonicalAadInput
): string {
  const keyBuf = decodeAndValidateSealKey(sealKeyHeader);
  const iv = crypto.randomBytes(GCM_IV_BYTES);
  const { aadBytes, aadBindingHash } = deriveCanonicalAadBytesAndHash(aadInput);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');

  try {
    const cipher = crypto.createCipheriv('aes-256-gcm', keyBuf, iv, {
      authTagLength: GCM_TAG_BYTES
    });
    cipher.setAAD(aadBytes);
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();

    const envelope: SealedIdempotencyEnvelope = {
      v: 1,
      alg: 'AES-256-GCM',
      ivB64u: iv.toString('base64url'),
      tagB64u: tag.toString('base64url'),
      ciphertextB64u: encrypted.toString('base64url'),
      aadBindingHash
    };
    return JSON.stringify(envelope);
  } finally {
    keyBuf.fill(0);
    plaintext.fill(0);
  }
}

/**
 * 6-Step Sealed Replay Verification & Decryption Procedure (Blocker 5):
 * 1. Validate X-Idempotency-Seal-Key syntax & 32-byte decoded length (400 INVALID_SEAL_KEY)
 * 2. Parse & schema-validate stored SealedIdempotencyEnvelope (422 SEAL_ENVELOPE_INTEGRITY_FAILED)
 * 3. Reconstruct canonical expectedAadBytes
 * 4. Constant-time pre-check expectedBindingHash === envelope.aadBindingHash (422 SEAL_ENVELOPE_INTEGRITY_FAILED)
 * 5. Supply expectedAadBytes to GCM setAAD + setAuthTag and decrypt (422 SEAL_KEY_DECRYPTION_FAILED on wrong key/tag)
 * 6. Parse decrypted JSON cleanly in RAM, immediately zeroizing key buffer in finally block
 */
export function unsealIdempotentResponse<T>(
  sealKeyHeader: string,
  serializedEnvelope: string,
  aadInput: CanonicalAadInput
): T {
  const keyBuf = decodeAndValidateSealKey(sealKeyHeader);

  try {
    let rawParsed: unknown;
    try {
      rawParsed = JSON.parse(serializedEnvelope);
    } catch {
      throw AppError.unprocessable(
        'Stored sealed replay envelope is malformed JSON.',
        STANDARD_ERROR_CODES.SEAL_ENVELOPE_INTEGRITY_FAILED
      );
    }

    const envRes = SealedIdempotencyEnvelopeSchema.safeParse(rawParsed);
    if (!envRes.success) {
      throw AppError.unprocessable(
        'Stored sealed replay envelope failed structural integrity validation.',
        STANDARD_ERROR_CODES.SEAL_ENVELOPE_INTEGRITY_FAILED
      );
    }
    const env = envRes.data;

    const { aadBytes, aadBindingHash: expectedHash } = deriveCanonicalAadBytesAndHash(aadInput);
    const actualHashBuf = Buffer.from(env.aadBindingHash, 'hex');
    const expectedHashBuf = Buffer.from(expectedHash, 'hex');
    if (
      actualHashBuf.length !== expectedHashBuf.length ||
      !crypto.timingSafeEqual(actualHashBuf, expectedHashBuf)
    ) {
      throw AppError.unprocessable(
        'Sealed replay context binding verification failed.',
        STANDARD_ERROR_CODES.SEAL_ENVELOPE_INTEGRITY_FAILED
      );
    }

    const iv = Buffer.from(env.ivB64u, 'base64url');
    const tag = Buffer.from(env.tagB64u, 'base64url');
    const ciphertext = Buffer.from(env.ciphertextB64u, 'base64url');

    if (iv.length !== GCM_IV_BYTES || tag.length !== GCM_TAG_BYTES) {
      throw AppError.unprocessable(
        'Sealed replay IV or authentication tag length is invalid.',
        STANDARD_ERROR_CODES.SEAL_ENVELOPE_INTEGRITY_FAILED
      );
    }

    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuf, iv, {
        authTagLength: GCM_TAG_BYTES
      });
      decipher.setAAD(aadBytes);
      decipher.setAuthTag(tag);
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      const jsonText = decrypted.toString('utf8');
      decrypted.fill(0);
      return JSON.parse(jsonText) as T;
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw AppError.unprocessable(
        'X-Idempotency-Seal-Key could not decrypt the sealed receipt.',
        STANDARD_ERROR_CODES.SEAL_KEY_DECRYPTION_FAILED
      );
    }
  } finally {
    keyBuf.fill(0);
  }
}
