import { vi } from 'vitest';
import { i18nReady } from '@/i18n';

// Unit tests should not depend on a developer's uncommitted .env file or a
// live Supabase project. These values only satisfy client construction; tests
// that exercise Supabase behavior should mock the client explicitly.
vi.stubEnv('VITE_SUPABASE_URL', 'http://127.0.0.1:54321');
vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'test-anon-key');

await i18nReady;
