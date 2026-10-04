import { describe, expect, it } from 'vitest';
import { validateEnvironment } from './environment.js';

const secret = 'a'.repeat(32);
const baseEnvironment = (): NodeJS.ProcessEnv => ({
  NODE_ENV: 'development',
  OPENAI_API_KEY: 'openai-test-key',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'supabase-anon-key',
  DATABASE_URL: 'postgresql://postgres:password@example.supabase.co:5432/postgres',
  CALENDAR_SIGNING_SECRET: secret,
  IDENTITY_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  IDENTITY_HMAC_SECRET: secret,
  OTP_HMAC_SECRET: secret,
  WEBSITE_CHAT_SIGNING_SECRET: secret,
});

const productionEnvironment = (): NodeJS.ProcessEnv => ({
  ...baseEnvironment(),
  NODE_ENV: 'production',
  BASE_URL: 'https://example.com',
  SUPABASE_SECRET_KEY: 'sb_secret_test',
  DB_SSL_MODE: 'verify-full',
  APPOINTMENT_ACTION_SECRET: secret,
  WEBSITE_CHAT_ALLOWED_ORIGINS: 'https://example.com',
  WHATSAPP_ACCESS_TOKEN: 'whatsapp-access-token',
  WHATSAPP_APP_SECRET: secret,
  WHATSAPP_PHONE_NUMBER_ID: 'phone-number-id',
  WHATSAPP_VERIFY_TOKEN: 'verify-token',
  WHATSAPP_AUTH_ENABLED: 'false',
  WHATSAPP_REMINDER_TEMPLATE_NAME: 'appointment_reminder',
  WHATSAPP_REMINDER_TEMPLATE_LANGUAGE: 'en_US',
  WHATSAPP_REMINDER_TEMPLATE_LANGUAGE_AR: 'ar',
  WHATSAPP_REVIEW_TEMPLATE_NAME: 'appointment_review_request',
  WHATSAPP_REVIEW_TEMPLATE_LANGUAGE: 'en_US',
  WHATSAPP_REVIEW_TEMPLATE_LANGUAGE_AR: 'ar',
});

describe('startup environment validation', () => {
  it('accepts a complete development environment', () => {
    expect(() => validateEnvironment(baseEnvironment())).not.toThrow();
  });

  it('reports missing core variables without exposing configured values', () => {
    const env = baseEnvironment();
    delete env.OPENAI_API_KEY;
    delete env.DATABASE_URL;

    expect(() => validateEnvironment(env)).toThrow(
      'OPENAI_API_KEY is required.\n- DATABASE_URL is required.'
    );
  });

  it('temporarily accepts the legacy database variable during cutover', () => {
    const env = baseEnvironment();
    env.SUPABASE_DATABASE_KEY = env.DATABASE_URL;
    delete env.DATABASE_URL;
    expect(() => validateEnvironment(env)).not.toThrow();
  });

  it('requires channel and action configuration in production', () => {
    const env = { ...baseEnvironment(), NODE_ENV: 'production' };

    expect(() => validateEnvironment(env)).toThrow('APPOINTMENT_ACTION_SECRET is required.');
    expect(() => validateEnvironment(env)).toThrow('WHATSAPP_APP_SECRET is required.');
  });

  it('allows production to run with WhatsApp authentication disabled', () => {
    expect(() => validateEnvironment(productionEnvironment())).not.toThrow();
  });

  it('requires the authentication template only when the feature is enabled', () => {
    const env = { ...productionEnvironment(), WHATSAPP_AUTH_ENABLED: 'true' };

    expect(() => validateEnvironment(env)).toThrow(
      'WHATSAPP_AUTH_TEMPLATE_NAME is required when WHATSAPP_AUTH_ENABLED is true.'
    );
    expect(() => validateEnvironment(env)).toThrow(
      'WHATSAPP_AUTH_TEMPLATE_LANGUAGE is required when WHATSAPP_AUTH_ENABLED is true.'
    );
  });

  it('rejects malformed encryption keys, URLs, and pool sizes', () => {
    const env = {
      ...baseEnvironment(),
      SUPABASE_URL: 'not-a-url',
      IDENTITY_ENCRYPTION_KEY: 'too-short',
      DB_POOL_MAX: '0',
    };

    expect(() => validateEnvironment(env)).toThrow(
      'SUPABASE_URL must be a valid HTTP or HTTPS URL.'
    );
    expect(() => validateEnvironment(env)).toThrow(
      'IDENTITY_ENCRYPTION_KEY must be a 32-byte base64 value'
    );
    expect(() => validateEnvironment(env)).toThrow(
      'DB_POOL_MAX must be an integer between 1 and 50.'
    );
  });

  it('rejects a pool size above the safe ceiling', () => {
    const env = { ...baseEnvironment(), DB_POOL_MAX: '10000' };

    expect(() => validateEnvironment(env)).toThrow(
      'DB_POOL_MAX must be an integer between 1 and 50.'
    );
  });

  it('treats a blank DATABASE_URL as absent and falls back to the legacy variable', () => {
    const blankPrimary = {
      ...baseEnvironment(),
      DATABASE_URL: '   ',
      SUPABASE_DATABASE_KEY: 'postgresql://postgres:password@localhost:5432/clinic',
    };

    expect(() => validateEnvironment(blankPrimary)).not.toThrow();

    // With neither variable set, the blank one must still be reported missing.
    expect(() =>
      validateEnvironment({ ...baseEnvironment(), DATABASE_URL: '   ', SUPABASE_DATABASE_KEY: '' })
    ).toThrow('DATABASE_URL is required.');
  });

  it('accepts supported database SSL modes', () => {
    for (const DB_SSL_MODE of ['disable', 'require', 'verify-full']) {
      expect(() => validateEnvironment({ ...baseEnvironment(), DB_SSL_MODE })).not.toThrow();
    }
  });

  it('rejects unsupported database SSL modes', () => {
    expect(() => validateEnvironment({ ...baseEnvironment(), DB_SSL_MODE: 'insecure' })).toThrow(
      'DB_SSL_MODE must be disable, require, or verify-full.'
    );
  });

  it('accepts the default billing markup and rejects out-of-range values', () => {
    expect(() =>
      validateEnvironment({ ...baseEnvironment(), BILLING_MARKUP_PERCENT: '15' })
    ).not.toThrow();
    expect(() =>
      validateEnvironment({ ...baseEnvironment(), BILLING_MARKUP_PERCENT: '1001' })
    ).toThrow('BILLING_MARKUP_PERCENT must be a number between 0 and 1000.');
  });
});
