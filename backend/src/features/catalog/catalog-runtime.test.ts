import { beforeEach, describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/platform/database/pool.js', () => ({ pool: { query: database.query } }));

import { assertReceptionistV2CatalogReady } from './catalog-runtime.js';

beforeEach(() => {
  database.query.mockReset();
});

describe('declarative catalog runtime validation', () => {
  it('accepts a catalog with approved discovery rows', async () => {
    database.query.mockResolvedValueOnce({
      rowCount: 1,
      rows: [{ service_count: 3 }],
    });
    await expect(assertReceptionistV2CatalogReady()).resolves.toBe('declarative-v1');
  });

  it('rejects a catalog with no approved services', async () => {
    database.query.mockResolvedValueOnce({
      rowCount: 1,
      rows: [{ service_count: 0 }],
    });
    await expect(assertReceptionistV2CatalogReady()).rejects.toThrow(
      'No approved services',
    );
  });
});
