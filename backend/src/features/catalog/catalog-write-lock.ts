import type { PoolClient } from 'pg';

export const CATALOG_WRITE_LOCK_NAME = 'outpatient-catalog-import';

/** Serialize file imports and dashboard mutations that share catalog ownership state. */
export const lockCatalogWrite = async (client: PoolClient): Promise<void> => {
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtextextended('${CATALOG_WRITE_LOCK_NAME}', 0))`
  );
};
