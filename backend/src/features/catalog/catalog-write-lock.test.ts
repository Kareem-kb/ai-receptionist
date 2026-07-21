import { readFile } from 'node:fs/promises';
import type { PoolClient } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { CATALOG_WRITE_LOCK_NAME, lockCatalogWrite } from './catalog-write-lock.js';

const compactSql = (value: unknown): string => String(value).replace(/\s+/g, ' ').trim();

describe('catalog write serialization', () => {
  it('uses the same transaction-scoped advisory key as file imports', async () => {
    const query = vi.fn().mockResolvedValue({ rowCount: 1, rows: [] });

    await lockCatalogWrite({ query } as unknown as PoolClient);

    expect(query).toHaveBeenCalledOnce();
    expect(compactSql(query.mock.calls[0][0])).toBe(
      `SELECT pg_advisory_xact_lock(hashtextextended('${CATALOG_WRITE_LOCK_NAME}', 0))`
    );
  });

  it.each([
    './admin/services.commands.ts',
    './admin/variants.commands.ts',
    './admin/pricing.commands.ts',
    './admin/clinical.commands.ts',
    './admin/departments.commands.ts',
    './import/catalog.importer.ts',
  ])('locks immediately after every transaction begins in %s', async (relativePath) => {
    const source = await readFile(new URL(relativePath, import.meta.url), 'utf8');
    const transactionCount = source.match(/await client\.query\('BEGIN'\);/g)?.length ?? 0;
    const serializedCount =
      source.match(/await client\.query\('BEGIN'\);\s*await lockCatalogWrite\(client\);/g)
        ?.length ?? 0;

    expect(transactionCount).toBeGreaterThan(0);
    expect(serializedCount).toBe(transactionCount);
  });
});
