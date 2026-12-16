import 'server-only';

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

function encryptionKey() {
  const key = Buffer.from(process.env.PAYMENT_CREDENTIAL_ENCRYPTION_KEY?.trim() || '', 'base64');
  if (key.length !== 32) {
    throw new Error('Secure payout storage is not configured. Set PAYMENT_CREDENTIAL_ENCRYPTION_KEY to a base64-encoded 32-byte key.');
  }
  return key;
}

export function encryptMerchantPayoutDetails(details: object) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(details), 'utf8'),
    cipher.final()
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
}

export function decryptMerchantPayoutDetails(value: string) {
  const payload = Buffer.from(value, 'base64url');
  if (payload.length < 29) throw new Error('Stored payout destination is invalid.');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), payload.subarray(0, 12));
  decipher.setAuthTag(payload.subarray(12, 28));
  const plaintext = Buffer.concat([
    decipher.update(payload.subarray(28)),
    decipher.final()
  ]).toString('utf8');
  return JSON.parse(plaintext) as unknown;
}
