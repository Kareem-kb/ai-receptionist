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

import {
  hasActiveVariantRouteConflict,
  variantRoutingChanged,
  variantsCommandsRouter,
} from './variants.commands.js';

const app = express();
app.use(express.json());
app.use(variantsCommandsRouter);

const variantId = '9fd9c46a-0ca6-41f7-b1cc-d038b64d1ac4';
const serviceId = 'b8f902f8-6d84-47a5-9a91-e213cbd0a3ca';
const firstDoctorId = '1b1ed065-cf81-40bc-9525-9622dccd87a7';
const secondDoctorId = 'dcdb5227-c27e-4750-a483-e8e9381bcd36';

const payload = {
  code: 'CONSULT.DOCTOR',
  scopeType: 'doctor' as const,
  doctorId: firstDoctorId,
  department: null,
  doctorRank: null,
  adultApplicable: null,
  pediatricApplicable: null,
  minAgeYears: null,
  maxAgeYears: null,
  nameEn: 'Doctor consultation',
  nameAr: 'استشارة الطبيب',
  status: 'active' as const,
};

const storedVariant = {
  id: variantId,
  service_id: serviceId,
  code: payload.code,
  scope_type: payload.scopeType,
  doctor_id: payload.doctorId,
  department: payload.department,
  doctor_rank: payload.doctorRank,
  adult_applicable: payload.adultApplicable,
  pediatric_applicable: payload.pediatricApplicable,
  min_age_years: payload.minAgeYears,
  max_age_years: payload.maxAgeYears,
  name_en: payload.nameEn,
  name_ar: payload.nameAr,
  status: payload.status,
};

const ok = (rows: unknown[] = []) => ({ rowCount: rows.length, rows });

describe('catalog variant commands', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connect.mockResolvedValue({ query: mocks.clientQuery, release: mocks.release });
    mocks.clientQuery.mockResolvedValue(ok());
  });

  it('rejects malformed resource IDs before opening a database transaction', async () => {
    const response = await request(app).post('/catalog/services/not-a-uuid/variants').send(payload);

    expect(response.status).toBe(400);
    expect(response.body.error).toContain('service ID');
    expect(mocks.connect).not.toHaveBeenCalled();
  });

  it('blocks routing changes after any price version references the variant', async () => {
    mocks.clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT * FROM private.service_variants')) return ok([storedVariant]);
      if (sql.includes('SELECT 1 FROM private.service_price_versions'))
        return ok([{ exists: true }]);
      return ok();
    });

    const response = await request(app)
      .patch(`/catalog/variants/${variantId}`)
      .send({ ...payload, doctorId: secondDoctorId });

    expect(response.status).toBe(409);
    expect(response.body.error).toContain('Create a new variant');
    expect(mocks.clientQuery).toHaveBeenCalledWith('ROLLBACK');
    expect(
      mocks.clientQuery.mock.calls.some(([sql]) =>
        String(sql).includes('UPDATE private.service_variants')
      )
    ).toBe(false);
  });

  it('allows labels to change and marks the variant as dashboard-owned', async () => {
    mocks.clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT * FROM private.service_variants')) return ok([storedVariant]);
      if (sql.includes('UPDATE private.service_variants')) {
        return ok([{ ...storedVariant, name_en: 'Updated consultation' }]);
      }
      return ok();
    });

    const response = await request(app)
      .patch(`/catalog/variants/${variantId}`)
      .send({ ...payload, nameEn: 'Updated consultation' });

    expect(response.status).toBe(200);
    expect(mocks.clientQuery).not.toHaveBeenCalledWith(
      expect.stringContaining('SELECT 1 FROM private.service_price_versions'),
      expect.anything()
    );
    expect(mocks.clientQuery).toHaveBeenCalledWith(
      expect.stringContaining(`metadata=metadata || '{"managed_by":"dashboard"}'::jsonb`),
      expect.arrayContaining([variantId])
    );
    expect(mocks.clientQuery).toHaveBeenCalledWith('COMMIT');
  });

  it('normalizes PostgreSQL numeric values when detecting routing changes', () => {
    expect(
      variantRoutingChanged(
        {
          ...storedVariant,
          scope_type: 'age',
          doctor_id: null,
          adult_applicable: true,
          min_age_years: '18.00',
          max_age_years: '130.00',
        },
        {
          ...payload,
          scopeType: 'age',
          doctorId: null,
          adultApplicable: true,
          minAgeYears: 18,
          maxAgeYears: 130,
        }
      )
    ).toBe(false);
  });

  it('checks intersecting age ranges for the same active routing selector', async () => {
    const query = vi.fn().mockResolvedValue(ok([{ exists: true }]));
    const value = {
      ...payload,
      scopeType: 'department' as const,
      doctorId: null,
      department: 'Pediatrics',
      adultApplicable: false,
      pediatricApplicable: true,
      minAgeYears: 10,
      maxAgeYears: 30,
    };

    await expect(
      hasActiveVariantRouteConflict(
        { query } as never,
        serviceId,
        value,
        variantId
      )
    ).resolves.toBe(true);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("numrange(existing.min_age_years, existing.max_age_years, '[]')"),
      [
        serviceId,
        'department',
        null,
        'Pediatrics',
        null,
        false,
        true,
        10,
        30,
        variantId,
      ]
    );
  });
});
