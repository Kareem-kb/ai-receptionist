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
  requireAdmin: (_req: Request, _res: Response, next: NextFunction) => next(),
  authenticatedRole: () => 'admin',
  authenticatedUser: () => ({
    id: 'ba1629ff-7701-4e17-bd6d-9fc0ca021d4b',
    email: 'admin@example.com',
  }),
}));

import { departmentsCommandsRouter } from './departments.commands.js';

const app = express();
app.use(express.json());
app.use(departmentsCommandsRouter);

const departmentId = '9fd9c46a-0ca6-41f7-b1cc-d038b64d1ac4';
const ok = (rows: unknown[] = []) => ({ rowCount: rows.length, rows });

describe('catalog department commands', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connect.mockResolvedValue({ query: mocks.clientQuery, release: mocks.release });
  });

  it('blocks renaming a referenced English department name', async () => {
    mocks.clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT * FROM private.catalog_departments')) {
        return ok([{ id: departmentId, name_en: 'Dental Clinic', name_ar: 'عيادة الأسنان' }]);
      }
      if (sql.includes('SELECT EXISTS')) return ok([{ used: true }]);
      return ok();
    });

    const response = await request(app)
      .patch(`/catalog/departments/${departmentId}`)
      .send({ nameEn: 'Dentistry', nameAr: 'طب الأسنان' });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: 'department_rename_in_use' });
    expect(mocks.clientQuery).toHaveBeenCalledWith('ROLLBACK');
    expect(
      mocks.clientQuery.mock.calls.some(([sql]) =>
        String(sql).includes('UPDATE private.catalog_departments')
      )
    ).toBe(false);
  });

  it('allows the Arabic display name to change without rewriting live routing', async () => {
    mocks.clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT * FROM private.catalog_departments')) {
        return ok([{ id: departmentId, name_en: 'Dental Clinic', name_ar: 'عيادة الأسنان' }]);
      }
      if (sql.includes('UPDATE private.catalog_departments')) {
        return ok([{ id: departmentId, name_en: 'Dental Clinic', name_ar: 'طب الأسنان' }]);
      }
      return ok();
    });

    const response = await request(app)
      .patch(`/catalog/departments/${departmentId}`)
      .send({ nameEn: 'Dental Clinic', nameAr: 'طب الأسنان' });

    expect(response.status).toBe(200);
    expect(mocks.clientQuery).not.toHaveBeenCalledWith(
      expect.stringContaining('SELECT EXISTS'),
      expect.anything()
    );
    expect(mocks.clientQuery).toHaveBeenCalledWith('COMMIT');
  });
});
