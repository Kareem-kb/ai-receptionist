import type { PoolClient } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { databaseValidation } from './catalog-admin.shared.js';

describe('catalog admin validation severity', () => {
  it('keeps an expired active offer visible as a warning without blocking unrelated saves', async () => {
    const query = vi.fn().mockResolvedValue({
      rowCount: 2,
      rows: [
        {
          error_code: 'expired_active_offer',
          entity_code: 'OFFER.OLD',
          detail: 'Active offer has already expired.',
        },
        {
          error_code: 'missing_price',
          entity_code: 'SERVICE.ONE',
          detail: 'No approved price.',
        },
      ],
    });

    await expect(databaseValidation({ query } as unknown as PoolClient)).resolves.toEqual([
      {
        code: 'missing_price',
        entity: 'SERVICE.ONE',
        detail: 'No approved price.',
      },
    ]);
  });
});
