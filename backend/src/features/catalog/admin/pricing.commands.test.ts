import express, { type NextFunction, type Request, type Response } from 'express';
import type { PoolClient } from 'pg';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  clientQuery: vi.fn(),
  connect: vi.fn(),
  release: vi.fn(),
}));

vi.mock('@/platform/database/pool.js', () => ({
  pool: { connect: mocks.connect },
}));

vi.mock('@/platform/auth/auth.middleware.js', () => ({
  requireAdmin: (req: Request, _res: Response, next: NextFunction) => {
    Object.assign(req, {
      user: {
        id: 'admin-user',
        email: 'admin@example.com',
        app_metadata: { role: 'admin' },
      },
    });
    next();
  },
  authenticatedRole: () => 'admin',
  authenticatedUser: (req: Request) => (req as Request & { user?: unknown }).user,
}));

import {
  catalogDateOnly,
  pricingCommandsRouter,
  scheduleApprovedPrice,
} from './pricing.commands.js';

const app = express();
app.use(express.json());
app.use(pricingCommandsRouter);

const ok = (rows: unknown[] = []) => ({ rowCount: rows.length, rows });

describe('catalog price scheduling invariants', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connect.mockResolvedValue({ query: mocks.clientQuery, release: mocks.release });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('treats the Jeddah calendar day as today at the UTC date boundary', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-20T21:30:00.000Z'));
    const query = vi.fn().mockResolvedValue(ok());

    await scheduleApprovedPrice(
      { query } as unknown as PoolClient,
      'service-id',
      null,
      '2026-07-21',
      null
    );

    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0][0]).toContain("SET approval_status='retired'");
    expect(query.mock.calls[0][0]).not.toContain('SET effective_to');
  });

  it('normalizes database DATE values without relying on Date string formatting', () => {
    expect(catalogDateOnly('2026-07-20')).toBe('2026-07-20');
    expect(catalogDateOnly(new Date('2026-07-19T21:00:00.000Z'))).toBe('2026-07-20');
  });

  it('locks the service-variant group before approving a draft price', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-21T09:00:00.000Z'));
    const priceId = '15d88366-29a2-4c1b-996c-cfd170f38080';
    const serviceId = 'b8f902f8-6d84-47a5-9a91-e213cbd0a3ca';

    mocks.clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT service_id, variant_id, effective_from::text')) {
        return ok([{ service_id: serviceId, variant_id: null, effective_from: '2026-07-20' }]);
      }
      if (sql.includes('SELECT *, effective_from::text')) {
        return ok([
          {
            id: priceId,
            service_id: serviceId,
            variant_id: null,
            version: 2,
            effective_from: '2026-07-20',
            source_kind: 'clinic',
            approval_status: 'draft',
          },
        ]);
      }
      if (sql.includes('WHERE id=$1 RETURNING *')) {
        return ok([{ id: priceId, approval_status: 'approved' }]);
      }
      return ok();
    });

    const response = await request(app)
      .patch(`/catalog/prices/${priceId}/status`)
      .send({ approvalStatus: 'approved', reviewDate: '2027-01-01' });

    expect(response.status).toBe(200);
    const calls = mocks.clientQuery.mock.calls.map(([sql]) => String(sql));
    const lookupIndex = calls.findIndex((sql) => sql.includes('SELECT service_id, variant_id'));
    const lockIndex = calls.findIndex((sql) => sql.includes('catalog-price:'));
    const rowLockIndex = calls.findIndex((sql) => sql.includes('FOR UPDATE'));

    expect(lookupIndex).toBeGreaterThanOrEqual(0);
    expect(lockIndex).toBeGreaterThan(lookupIndex);
    expect(rowLockIndex).toBeGreaterThan(lockIndex);
    expect(mocks.clientQuery.mock.calls[lockIndex][1]).toEqual([serviceId, null]);
    expect(mocks.clientQuery).toHaveBeenCalledWith(
      expect.stringContaining(
        "UPDATE private.service_price_versions SET approval_status='retired'"
      ),
      [serviceId, null, '2026-07-20', priceId]
    );
    expect(mocks.clientQuery).toHaveBeenCalledWith(
      'SELECT * FROM private.validate_outpatient_catalog($1::date)',
      ['2026-07-21']
    );
  });

  it('rejects approval when the linked service variant is not active', async () => {
    const priceId = '15d88366-29a2-4c1b-996c-cfd170f38080';
    const serviceId = 'b8f902f8-6d84-47a5-9a91-e213cbd0a3ca';
    const variantId = '9fd9c46a-0ca6-41f7-b1cc-d038b64d1ac4';

    mocks.clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT service_id, variant_id, effective_from::text')) {
        return ok([{ service_id: serviceId, variant_id: variantId, effective_from: '2026-07-20' }]);
      }
      if (sql.includes('SELECT *, effective_from::text')) {
        return ok([
          {
            id: priceId,
            service_id: serviceId,
            variant_id: variantId,
            version: 2,
            effective_from: '2026-07-20',
            source_kind: 'clinic',
            approval_status: 'draft',
          },
        ]);
      }
      if (sql.includes('FROM private.service_variants')) return ok();
      return ok();
    });

    const response = await request(app)
      .patch(`/catalog/prices/${priceId}/status`)
      .send({ approvalStatus: 'approved', reviewDate: '2027-01-01' });

    expect(response.status).toBe(400);
    expect(response.body.error).toContain('active service variants');
    expect(mocks.clientQuery).not.toHaveBeenCalledWith(
      expect.stringContaining('SET approval_status=$2'),
      expect.anything()
    );
  });

  it('rejects an active offer linked to a non-active service', async () => {
    const serviceId = 'b8f902f8-6d84-47a5-9a91-e213cbd0a3ca';
    mocks.clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT status FROM private.catalog_services')) {
        return ok([{ status: 'inactive' }]);
      }
      return ok();
    });

    const response = await request(app).post('/catalog/offers').send({
      code: 'OFFER.INACTIVE.SERVICE',
      nameEn: 'Inactive target offer',
      nameAr: 'عرض لخدمة غير نشطة',
      descriptionEn: 'Should not become active.',
      descriptionAr: 'يجب ألا يصبح نشطًا.',
      serviceId,
      category: null,
      department: null,
      discountType: 'informational',
      discountValue: null,
      eligibility: {},
      startsAt: '2026-07-21T00:00:00Z',
      endsAt: null,
      priority: 100,
      status: 'active',
      reviewDate: '2027-01-01',
    });

    expect(response.status).toBe(400);
    expect(response.body.error).toContain('active catalog service');
    expect(mocks.clientQuery).toHaveBeenCalledWith('ROLLBACK');
    expect(
      mocks.clientQuery.mock.calls.some(([sql]) =>
        String(sql).includes('INSERT INTO private.offers')
      )
    ).toBe(false);
  });
});
