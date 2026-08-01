import { pool } from '@/platform/database/pool.js';

export type Language = 'en' | 'ar';

export const getActiveCatalogVersion = (): string => 'declarative-v1';

export const assertCatalogReady = async (): Promise<string> => {
  const result = await pool.query<{ service_count: number }>(
    `SELECT count(*)::int AS service_count
       FROM catalog.service_discovery_v`
  );
  if (!result.rows[0]?.service_count) {
    throw new Error('No approved services are available in catalog.service_discovery_v.');
  }
  return 'declarative-v1';
};
