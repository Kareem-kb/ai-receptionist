const baseRequiredVariables = [
  'NODE_ENV',
  'OPENAI_API_KEY',
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'CALENDAR_SIGNING_SECRET',
  'IDENTITY_ENCRYPTION_KEY',
  'IDENTITY_HMAC_SECRET',
  'OTP_HMAC_SECRET',
  'WEBSITE_CHAT_SIGNING_SECRET',
] as const;

const productionRequiredVariables = [
  'BASE_URL',
  'SUPABASE_SECRET_KEY',
  'DB_SSL_MODE',
  'APPOINTMENT_ACTION_SECRET',
  'WEBSITE_CHAT_ALLOWED_ORIGINS',
  'WHATSAPP_ACCESS_TOKEN',
  'WHATSAPP_APP_SECRET',
  'WHATSAPP_PHONE_NUMBER_ID',
  'WHATSAPP_VERIFY_TOKEN',
  'WHATSAPP_REMINDER_TEMPLATE_NAME',
  'WHATSAPP_REMINDER_TEMPLATE_LANGUAGE',
  'WHATSAPP_REMINDER_TEMPLATE_LANGUAGE_AR',
  'WHATSAPP_REVIEW_TEMPLATE_NAME',
  'WHATSAPP_REVIEW_TEMPLATE_LANGUAGE',
  'WHATSAPP_REVIEW_TEMPLATE_LANGUAGE_AR',
] as const;

const strongSecretVariables = [
  'CALENDAR_SIGNING_SECRET',
  'APPOINTMENT_ACTION_SECRET',
  'IDENTITY_HMAC_SECRET',
  'OTP_HMAC_SECRET',
  'WEBSITE_CHAT_SIGNING_SECRET',
] as const;

const isConfigured = (value: string | undefined): value is string => Boolean(value?.trim());

// Same rule as `isConfigured`, but hands back the value so it can be used
// directly. pool.ts applies the identical rule so a blank DATABASE_URL can
// never pass validation here and then be treated as present there.
const configuredValue = (value: string | undefined): string | undefined =>
  value?.trim() || undefined;

const isValidUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const hasValidEncryptionKey = (value: string): boolean => {
  if (/^[a-f\d]{64}$/i.test(value)) return true;
  // Buffer.from never throws for string input, so a try/catch here is dead
  // code. Decoded length is the only reliable check; entropy is a property of
  // how the key was generated, not something a startup validator can verify.
  return Buffer.from(value, 'base64').length === 32;
};

export const validateEnvironment = (env: NodeJS.ProcessEnv = process.env): void => {
  const issues: string[] = [];
  const requiredVariables =
    env.NODE_ENV === 'production'
      ? [...baseRequiredVariables, ...productionRequiredVariables]
      : baseRequiredVariables;

  for (const name of requiredVariables) {
    if (!isConfigured(env[name])) issues.push(`${name} is required.`);
  }
  if (!isConfigured(env.DATABASE_URL) && !isConfigured(env.SUPABASE_DATABASE_KEY)) {
    issues.push('DATABASE_URL is required.');
  }

  if (isConfigured(env.NODE_ENV) && !['development', 'test', 'production'].includes(env.NODE_ENV)) {
    issues.push('NODE_ENV must be development, test, or production.');
  }
  if (isConfigured(env.SUPABASE_URL) && !isValidUrl(env.SUPABASE_URL)) {
    issues.push('SUPABASE_URL must be a valid HTTP or HTTPS URL.');
  }
  const databaseUrl =
    configuredValue(env.DATABASE_URL) ?? configuredValue(env.SUPABASE_DATABASE_KEY);
  if (isConfigured(databaseUrl) && !/^postgres(?:ql)?:\/\//i.test(databaseUrl)) {
    issues.push('DATABASE_URL must be a PostgreSQL connection string.');
  }
  if (isConfigured(env.BASE_URL) && !isValidUrl(env.BASE_URL)) {
    issues.push('BASE_URL must be a valid HTTP or HTTPS URL.');
  }
  if (
    isConfigured(env.DB_SSL_MODE) &&
    !['disable', 'require', 'verify-full'].includes(env.DB_SSL_MODE.trim().toLowerCase())
  ) {
    issues.push('DB_SSL_MODE must be disable, require, or verify-full.');
  }
  if (isConfigured(env.WEBSITE_CHAT_ALLOWED_ORIGINS)) {
    const origins = env.WEBSITE_CHAT_ALLOWED_ORIGINS.split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
    if (!origins.length || origins.some((origin) => !isValidUrl(origin))) {
      issues.push(
        'WEBSITE_CHAT_ALLOWED_ORIGINS must contain valid comma-separated HTTP or HTTPS URLs.'
      );
    }
  }
  if (
    isConfigured(env.IDENTITY_ENCRYPTION_KEY) &&
    !hasValidEncryptionKey(env.IDENTITY_ENCRYPTION_KEY)
  ) {
    issues.push(
      'IDENTITY_ENCRYPTION_KEY must be a 32-byte base64 value or 64 hexadecimal characters.'
    );
  }
  for (const name of strongSecretVariables) {
    if (isConfigured(env[name]) && env[name].length < 32) {
      issues.push(`${name} must contain at least 32 characters.`);
    }
  }
  if (
    isConfigured(env.DB_POOL_MAX) &&
    (!/^\d+$/.test(env.DB_POOL_MAX.trim()) ||
      Number(env.DB_POOL_MAX) < 1 ||
      Number(env.DB_POOL_MAX) > 50)
  ) {
    issues.push('DB_POOL_MAX must be an integer between 1 and 50.');
  }
  if (
    isConfigured(env.BILLING_MARKUP_PERCENT) &&
    (!/^\d+(?:\.\d+)?$/u.test(env.BILLING_MARKUP_PERCENT) ||
      Number(env.BILLING_MARKUP_PERCENT) > 1000)
  ) {
    issues.push('BILLING_MARKUP_PERCENT must be a number between 0 and 1000.');
  }
  if (
    isConfigured(env.WHATSAPP_AUTH_ENABLED) &&
    !['true', 'false'].includes(env.WHATSAPP_AUTH_ENABLED)
  ) {
    issues.push('WHATSAPP_AUTH_ENABLED must be true or false.');
  }
  if (env.WHATSAPP_AUTH_ENABLED === 'true') {
    for (const name of [
      'WHATSAPP_AUTH_TEMPLATE_NAME',
      'WHATSAPP_AUTH_TEMPLATE_LANGUAGE',
    ] as const) {
      if (!isConfigured(env[name]))
        issues.push(`${name} is required when WHATSAPP_AUTH_ENABLED is true.`);
    }
  }

  if (issues.length) {
    throw new Error(`Invalid environment configuration:\n- ${issues.join('\n- ')}`);
  }
};
