import { beforeEach, describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/platform/database/pool.js', () => ({ pool: { query: database.query } }));

import { assertReceptionistV2CatalogReady } from './catalog-runtime.js';

beforeEach(() => {
  database.query.mockReset();
});

describe('Receptionist V2 catalog runtime validation', () => {
  it('does not take the receptionist offline for an offer that has already ended', async () => {
    database.query
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ catalog_table: 'private.catalog_services' }],
      })
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ catalog_version: 'v-test' }] })
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ error_code: 'expired_active_offer', entity_code: 'OFFER.OLD' }],
      });

    await expect(assertReceptionistV2CatalogReady()).resolves.toBe('v-test');
  });

  it('still fails startup for a blocking catalog validation issue', async () => {
    database.query
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ catalog_table: 'private.catalog_services' }],
      })
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ catalog_version: 'v-test' }] })
      .mockResolvedValueOnce({
        rowCount: 2,
        rows: [
          { error_code: 'expired_active_offer', entity_code: 'OFFER.OLD' },
          { error_code: 'missing_price', entity_code: 'SERVICE.ONE' },
        ],
      });

    await expect(assertReceptionistV2CatalogReady()).rejects.toThrow('missing_price: SERVICE.ONE');
  });
});
