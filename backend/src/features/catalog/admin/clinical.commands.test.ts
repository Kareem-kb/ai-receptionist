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
  requireClinicalApprover: (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock('./catalog-admin.shared.js', () => ({
  auditChange: vi.fn(),
  firstIssue: (error: { issues: Array<{ message: string }> }) => error.issues[0]?.message,
  resolveDepartmentName: vi.fn(async (_client, value) => value),
  userContext: vi.fn(() => ({ id: 'admin-id', email: 'admin@example.com' })),
}));

import { clinicalCommandsRouter } from './clinical.commands.js';

const app = express();
app.use(express.json());
app.use(clinicalCommandsRouter);

const doctorId = '1b1ed065-cf81-40bc-9525-9622dccd87a7';
const otherDoctorId = 'dcdb5227-c27e-4750-a483-e8e9381bcd36';
const payload = {
  name: 'Dr. Yasmin Tariq',
  department: 'Dental Clinic',
  rank: 'General Dentist',
  languages: ['English', 'Arabic'],
  clinicalFocus: 'General dentistry',
  scheduleSummary: 'Sunday to Thursday',
  profile: {
    nameAr: 'د. ياسمين طارق',
    biographyEn: '',
    biographyAr: '',
    expertiseEn: [],
    expertiseAr: [],
    symptomKeywordsEn: [],
    symptomKeywordsAr: [],
    ageGroups: ['adult'],
    status: 'active',
    reviewDate: null,
  },
};
const ok = (rows: unknown[] = []) => ({ rowCount: rows.length, rows });

describe('doctor catalog identity writes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connect.mockResolvedValue({ query: mocks.clientQuery, release: mocks.release });
    mocks.clientQuery.mockResolvedValue(ok());
  });

  it('rejects creation when an importer identity already reserves the doctor name', async () => {
    mocks.clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT id FROM public.doctors')) return ok();
      if (sql.includes('FROM private.catalog_doctor_import_keys')) {
        return ok([{ doctor_id: otherDoctorId }]);
      }
      return ok();
    });

    const response = await request(app).post('/catalog/doctors').send(payload);

    expect(response.status).toBe(409);
    expect(response.body.error).toContain('assigned to another catalog import identity');
    expect(mocks.clientQuery).toHaveBeenCalledWith('ROLLBACK');
    expect(
      mocks.clientQuery.mock.calls.some(([sql]) =>
        String(sql).includes('INSERT INTO public.doctors')
      )
    ).toBe(false);
  });

  it('allows the reserved key when it belongs to the same existing doctor', async () => {
    mocks.clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT id FROM public.doctors')) return ok([{ id: doctorId }]);
      if (sql.includes('FROM private.catalog_doctor_import_keys')) {
        return ok([{ doctor_id: doctorId }]);
      }
      if (sql.includes('SELECT doctor_id FROM private.doctor_profiles')) return ok();
      if (sql.includes('UPDATE public.doctors')) return ok([{ id: doctorId }]);
      if (sql.includes('INSERT INTO private.catalog_doctor_import_keys')) {
        return ok([{ import_key: 'dr. yasmin tariq' }]);
      }
      if (sql.includes('INSERT INTO private.doctor_profiles')) {
        return ok([{ doctor_id: doctorId }]);
      }
      return ok();
    });

    const response = await request(app).post('/catalog/doctors').send(payload);

    expect(response.status).toBe(201);
    expect(response.body.id).toBe(doctorId);
    expect(mocks.clientQuery).toHaveBeenCalledWith('COMMIT');
  });
});
