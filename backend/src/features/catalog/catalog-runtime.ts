import { pool } from '@/platform/database/pool.js';

export type Language = 'en' | 'ar';
export type PaymentType = 'cash' | 'self_pay' | 'insurance' | 'unknown';
export type AgeGroup = 'adult' | 'pediatric';

export const getActiveCatalogVersion = (): string => 'declarative-v1';
export const isBlockingCatalogValidationCode = (): boolean => false;

export const assertReceptionistV2CatalogReady = async (): Promise<string> => {
  const result = await pool.query<{ service_count: number }>(
    `SELECT count(*)::int AS service_count
       FROM catalog.service_discovery_v`,
  );
  if (!result.rows[0]?.service_count) {
    throw new Error('No approved services are available in catalog.service_discovery_v.');
  }
  return 'declarative-v1';
};
