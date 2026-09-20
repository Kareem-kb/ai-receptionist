import { defineConfig } from 'vitest/config';

/**
 * Vitest configuration for the release gate suite.
 *
 * The gate:
 *  - runs against the real OpenAI model and a disposable database
 *  - requires RELEASE_GATE_ADMIN_DATABASE_URL and OPENAI_API_KEY
 *  - uses a global setup so the disposable database is provisioned once per run
 *  - is intentionally single-threaded (forkOptions/pool=forks, singleFork) so
 *    sequential scenarios that share the same patient identity stay ordered
 *  - gives each scenario up to 10 minutes because a full booking flow can make
 *    several model calls
 */
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['release-gate/**/*.gate.test.ts'],
    pool: 'forks',
    fileParallelism: false,
    testTimeout: 600_000,
    hookTimeout: 300_000,
    teardownTimeout: 120_000,
    alias: {
      '@': '/src',
    },
    reporters: ['verbose'],
    outputFile: {
      json: './release-gate/results.json',
    },
  },
});
