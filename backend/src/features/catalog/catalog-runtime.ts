import { pool } from '@/platform/database/pool.js';
import { getClinicYmd } from '@/platform/time/clinic-time.js';

export type Language = 'en' | 'ar';
export type PaymentType = 'cash' | 'self_pay' | 'insurance' | 'unknown';
export type AgeGroup = 'adult' | 'pediatric';

let activeCatalogVersion: string | null = null;

export const getActiveCatalogVersion = (): string | null => activeCatalogVersion;

export const isBlockingCatalogValidationCode = (code: string): boolean =>
  code !== 'expired_active_offer';

export const assertReceptionistV2CatalogReady = async (): Promise<string> => {
  const schema = await pool.query<{ catalog_table: string | null }>(
    `SELECT to_regclass('private.catalog_services')::text AS catalog_table`
  );
  if (!schema.rows[0]?.catalog_table) {
    throw new Error(
      'Receptionist V2 is enabled but the outpatient catalog migration has not been applied.'
    );
  }
  const imported = await pool.query<{ catalog_version: string }>(
    `SELECT catalog_version
     FROM private.catalog_imports
     ORDER BY imported_at DESC
     LIMIT 1`
  );
  if (!imported.rowCount) {
    throw new Error(
      'Receptionist V2 is enabled but no approved outpatient catalog has been imported.'
    );
  }
  const validation = await pool.query<{ error_code: string; entity_code: string }>(
    `SELECT error_code, entity_code FROM private.validate_outpatient_catalog($1::date)`,
    [getClinicYmd()]
  );
  // Expiry is enforced by every runtime offer query. A stale `active` status on an
  // already-ended offer must not take the entire receptionist offline at startup.
  const blockingValidation = validation.rows.filter((issue) =>
    isBlockingCatalogValidationCode(issue.error_code)
  );
  if (blockingValidation.length) {
    throw new Error(
      `Receptionist V2 catalog validation failed (${blockingValidation[0].error_code}: ${blockingValidation[0].entity_code}).`
    );
  }
  activeCatalogVersion = imported.rows[0].catalog_version;
  return activeCatalogVersion;
};
