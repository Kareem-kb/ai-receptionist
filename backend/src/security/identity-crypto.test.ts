import { beforeEach, describe, expect, it } from 'vitest';
import {
  createWebsiteSessionToken,
  decryptExternalId,
  encryptExternalId,
  hashExternalId,
  hashVerificationCode,
  verifyWebsiteSessionToken,
} from './identity-crypto.js';

describe('identity crypto', () => {
  beforeEach(() => {
    process.env.IDENTITY_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    process.env.IDENTITY_HMAC_SECRET = 'identity-hmac-secret-at-least-32-characters';
    process.env.OTP_HMAC_SECRET = 'verification-hmac-secret-at-least-32-characters';
    process.env.WEBSITE_CHAT_SIGNING_SECRET = 'website-session-secret-at-least-32-characters';
  });

  it('encrypts identities and decrypts them without storing plaintext', () => {
    const encrypted = encryptExternalId('966500000001');
    expect(encrypted).not.toContain('966500000001');
    expect(decryptExternalId(encrypted)).toBe('966500000001');
  });

  it('scopes lookup hashes to a channel', () => {
    expect(hashExternalId('whatsapp', '123')).not.toBe(hashExternalId('instagram', '123'));
  });

  it('binds verification codes to their challenge', () => {
    expect(hashVerificationCode('challenge-a', '123456')).not.toBe(hashVerificationCode('challenge-b', '123456'));
  });

  it('accepts valid website session tokens and rejects expired ones', () => {
    const valid = createWebsiteSessionToken('session-one', Date.now() + 60_000);
    const expired = createWebsiteSessionToken('session-one', Date.now() - 1);
    expect(verifyWebsiteSessionToken(valid)).toBe('session-one');
    expect(verifyWebsiteSessionToken(expired)).toBeNull();
  });
});
