import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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
        id: 'ba1629ff-7701-4e17-bd6d-9fc0ca021d4b',
        email: 'admin@example.com',
        app_metadata: { role: 'admin' },
      },
    });
    next();
  },
  authenticatedRole: () => 'admin',
  authenticatedUser: (req: Request) => (req as Request & { user?: unknown }).user,
}));

import { servicesCommandsRouter } from './services.commands.js';

const app = express();
app.use(express.json());
app.use(servicesCommandsRouter);

const serviceId = 'b8f902f8-6d84-47a5-9a91-e213cbd0a3ca';
const ok = (rows: unknown[] = [], rowCount = rows.length) => ({ rowCount, rows });
const serviceUpdate = (status: 'draft' | 'active' | 'inactive' | 'retired') => ({
  nphiesCode: null,
  loincCode: null,
  nameEn: 'Laboratory test',
  nameAr: 'تحليل مختبري',
  descriptionEn: '',
  descriptionAr: '',
  category: 'laboratory',
  department: null,
  unit: 'test',
  adultApplicable: true,
  pediatricApplicable: true,
  minAgeYears: null,
  maxAgeYears: null,
  assessmentRequired: false,
  prescriptionRequired: false,
  physicianOrderRequired: false,
  safetyLevel: 'routine',
  safetyNotesEn: '',
  safetyNotesAr: '',
  searchAliasesEn: [],
  searchAliasesAr: [],
  status,
  reviewDate: null,
});

describe('catalog service retirement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connect.mockResolvedValue({ query: mocks.clientQuery, release: mocks.release });
    mocks.clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT * FROM private.catalog_services')) {
        return ok([{ id: serviceId, code: 'LAB.RETIRED', status: 'active', metadata: {} }]);
      }
      if (sql.includes('SELECT package.code')) return ok();
      if (sql.includes('UPDATE private.service_price_versions')) return ok([], 2);
      if (sql.includes('UPDATE private.service_variants')) return ok([], 1);
      if (sql.includes('UPDATE private.offers')) return ok([], 1);
      if (sql.includes('UPDATE private.catalog_services')) {
        return ok([{ id: serviceId, code: 'LAB.RETIRED', status: 'retired' }]);
      }
      return ok();
    });
  });

  it('retires dependent commercial rows in order and preserves the service row', async () => {
    const response = await request(app).delete(`/catalog/services/${serviceId}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'retired' });
    const statements = mocks.clientQuery.mock.calls.map(([sql]) => String(sql));
    expect(statements).toContainEqual(expect.stringContaining('catalog_import_tombstones'));
    expect(statements.findIndex((sql) => sql.includes('UPDATE private.service_price_versions'))).toBeLessThan(
      statements.findIndex((sql) => sql.includes('UPDATE private.service_variants'))
    );
    expect(statements).not.toContainEqual(
      expect.stringContaining('DELETE FROM private.catalog_services')
    );
    expect(mocks.clientQuery).toHaveBeenCalledWith('COMMIT');
  });

  it('blocks retirement while an active package still depends on the service', async () => {
    mocks.clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT * FROM private.catalog_services')) {
        return ok([{ id: serviceId, code: 'LAB.RETIRED', status: 'active', metadata: {} }]);
      }
      if (sql.includes('SELECT package.code')) return ok([{ code: 'PACKAGE.ACTIVE' }]);
      return ok();
    });

    const response = await request(app).delete(`/catalog/services/${serviceId}`);

    expect(response.status).toBe(409);
    expect(response.body.error).toContain('PACKAGE.ACTIVE');
    expect(
      mocks.clientQuery.mock.calls.some(([sql]) => String(sql).includes('UPDATE private.service_price_versions'))
    ).toBe(false);
    expect(mocks.clientQuery).toHaveBeenCalledWith('ROLLBACK');
  });

  it('rejects retired status through the ordinary service PATCH before opening a transaction', async () => {
    const response = await request(app)
      .patch(`/catalog/services/${serviceId}`)
      .send(serviceUpdate('retired'));

    expect(response.status).toBe(400);
    expect(response.body.error).toContain('retirement action');
    expect(mocks.connect).not.toHaveBeenCalled();
  });

  it('does not let PATCH reactivate an already-retired historical service', async () => {
    mocks.clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT * FROM private.catalog_services')) {
        return ok([{ id: serviceId, code: 'LAB.RETIRED', status: 'retired', metadata: {} }]);
      }
      return ok();
    });

    const response = await request(app)
      .patch(`/catalog/services/${serviceId}`)
      .send(serviceUpdate('inactive'));

    expect(response.status).toBe(409);
    expect(response.body.error).toContain('cannot be edited or reactivated');
    expect(
      mocks.clientQuery.mock.calls.some(([sql]) => String(sql).includes('UPDATE private.catalog_services'))
    ).toBe(false);
    expect(mocks.clientQuery).toHaveBeenCalledWith('ROLLBACK');
  });
});
