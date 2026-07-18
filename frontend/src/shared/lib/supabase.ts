import { createClient } from '@supabase/supabase-js';

const configuredUrl = import.meta.env.VITE_SUPABASE_URL?.trim() ?? '';
const configuredAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() ?? '';

const hasValidUrl = (() => {
  try {
    const url = new URL(configuredUrl);
    return url.protocol === 'https:' || (import.meta.env.DEV && url.protocol === 'http:');
  } catch {
    return false;
  }
})();

export const frontendConfigurationError = !configuredUrl || !configuredAnonKey
  ? 'Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY.'
  : !hasValidUrl
    ? 'VITE_SUPABASE_URL must be a valid HTTPS URL.'
    : null;

if (frontendConfigurationError && import.meta.env.DEV) {
  console.error(`Frontend configuration error: ${frontendConfigurationError}`);
}

// Keep client construction safe so the app can render an actionable configuration
// screen instead of failing during module evaluation.
export const supabase = createClient(
  hasValidUrl ? configuredUrl : 'http://127.0.0.1:54321',
  configuredAnonKey || 'missing-publishable-key',
);
