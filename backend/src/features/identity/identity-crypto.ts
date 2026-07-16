import crypto from 'crypto';
import type { Channel } from '@/features/messaging/channels/types.js';

const getEncryptionKey = (): Buffer | null => {
  const configured = process.env.IDENTITY_ENCRYPTION_KEY;
  if (!configured) return null;

  const key = /^[a-f\d]{64}$/i.test(configured)
    ? Buffer.from(configured, 'hex')
    : Buffer.from(configured, 'base64');
  return key.length === 32 ? key : null;
};

const requireSecret = (name: 'IDENTITY_HMAC_SECRET' | 'OTP_HMAC_SECRET' | 'WEBSITE_CHAT_SIGNING_SECRET') => {
  const value = process.env[name];
  if (!value || value.length < 32) {
    throw new Error(`${name} must be configured with at least 32 characters.`);
  }
  return value;
};

export const identityCryptoConfigured = () => Boolean(
  getEncryptionKey()
  && process.env.IDENTITY_HMAC_SECRET
  && process.env.OTP_HMAC_SECRET,
);

export const hashExternalId = (channel: Channel, externalId: string): string => crypto
  .createHmac('sha256', requireSecret('IDENTITY_HMAC_SECRET'))
  .update(`${channel}:${externalId}`)
  .digest('hex');

export const encryptExternalId = (externalId: string): string => {
  const key = getEncryptionKey();
  if (!key) throw new Error('IDENTITY_ENCRYPTION_KEY must be a 32-byte base64 value or 64 hex characters.');

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(externalId, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), ciphertext.toString('base64url')].join('.');
};

export const decryptExternalId = (encrypted: string): string => {
  const key = getEncryptionKey();
  if (!key) throw new Error('IDENTITY_ENCRYPTION_KEY is not configured.');

  const [version, ivValue, tagValue, ciphertextValue] = encrypted.split('.');
  if (version !== 'v1' || !ivValue || !tagValue || !ciphertextValue) {
    throw new Error('Unsupported encrypted identity format.');
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivValue, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagValue, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextValue, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
};

export const hashVerificationCode = (challengeId: string, code: string): string => crypto
  .createHmac('sha256', requireSecret('OTP_HMAC_SECRET'))
  .update(`${challengeId}:${code}`)
  .digest('hex');

export const secureCompare = (left: string, right: string): boolean => {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
};

export const createWebsiteSessionToken = (sessionId: string, expiresAt: number): string => {
  const payload = `${sessionId}.${expiresAt}`;
  const signature = crypto
    .createHmac('sha256', requireSecret('WEBSITE_CHAT_SIGNING_SECRET'))
    .update(payload)
    .digest('base64url');
  return `${payload}.${signature}`;
};

export const verifyWebsiteSessionToken = (token: string): string | null => {
  const [sessionId, expiresValue, signature] = token.split('.');
  const expiresAt = Number(expiresValue);
  if (!sessionId || !signature || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) return null;
  const expected = createWebsiteSessionToken(sessionId, expiresAt).split('.')[2];
  return secureCompare(signature, expected) ? sessionId : null;
};
