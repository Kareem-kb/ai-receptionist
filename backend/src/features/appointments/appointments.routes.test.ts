import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  poolQuery: vi.fn(),
  clientQuery: vi.fn(),
  connect: vi.fn(),
  release: vi.fn(),
  schedule: vi.fn(),
  identity: vi.fn(),
}));

vi.mock('@/platform/database/pool.js', () => ({
  pool: {
    query: mocks.poolQuery,
    connect: mocks.connect,
  },
}));
vi.mock('@/features/appointments/clinic-directory.js', () => ({
  isDoctorScheduledAt: mocks.schedule,
}));
vi.mock('@/features/identity/identity.service.js', () => ({
  getOrCreateChannelIdentity: mocks.identity,
}));
vi.mock('@/platform/auth/auth.middleware.js', () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => {
    Object.assign(req, { user: { id: 'staff-user', app_metadata: { role: 'staff' } } });
    next();
  },
  requireAdmin: (_req: Request, _res: Response, next: NextFunction) => next(),
  requireCatalogAccess: (_req: Request, _res: Response, next: NextFunction) => next(),
  requireClinicalApprover: (_req: Request, _res: Response, next: NextFunction) => next(),
  authenticatedRole: () => 'staff',
  authenticatedUser: (req: Request) => (req as Request & { user?: unknown }).user,
}));

import { dashboardRouter } from '@/app/dashboard.routes.js';

const app = express();
app.use(express.json());
app.use('/api/dashboard', dashboardRouter);

const ok = (rows: unknown[] = []) => ({ rowCount: rows.length, rows });
const payload = {
  doctorId: '0a83a43f-2b92-4816-a194-a4ed86cbb0cf',
  date: '2026-08-02',
  time: '10:00',
  patientName: 'Test Patient',
  patientPhone: '+966500000001',
  visitReason: 'Routine consultation',
};

describe('dashboard appointment mutations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connect.mockResolvedValue({ query: mocks.clientQuery, release: mocks.release });
    mocks.schedule.mockReturnValue(true);
    mocks.identity.mockResolvedValue({ customerId: '2f943c8b-b376-490e-86cc-7d461cb4a802' });
  });

  it.each(['cancelled', 'completed', 'no_show'] as const)(
    'allows staff to mark a scheduled appointment %s',
    async (status) => {
      mocks.clientQuery
        .mockResolvedValueOnce(ok()) // BEGIN
        .mockResolvedValueOnce(ok()) // actor context
        .mockResolvedValueOnce(ok([{ id: 'appointment', status }]))
        .mockResolvedValueOnce(ok()); // COMMIT

      const response = await request(app)
        .patch('/api/dashboard/appointments/1c56dc8f-d41a-489d-a73e-f077fa92a3a0/status')
        .send({ status });
      expect(response.status).toBe(200);
      expect(response.body.status).toBe(status);
    }
  );

  it('rejects unsupported status values before opening a transaction', async () => {
    const response = await request(app)
      .patch('/api/dashboard/appointments/1c56dc8f-d41a-489d-a73e-f077fa92a3a0/status')
      .send({ status: 'rescheduled' });
    expect(response.status).toBe(400);
    expect(mocks.connect).not.toHaveBeenCalled();
  });

  it('creates an appointment with staff source and verified customer ownership', async () => {
    mocks.clientQuery
      .mockResolvedValueOnce(ok())
      .mockResolvedValueOnce(ok())
      .mockResolvedValueOnce(ok([{ id: payload.doctorId, name: 'Dr. One' }]))
      .mockResolvedValueOnce(
        ok([{ id: 'appointment-one', status: 'scheduled', doctor_name: 'Dr. One' }])
      )
      .mockResolvedValueOnce(ok());

    const response = await request(app).post('/api/dashboard/appointments').send(payload);
    expect(response.status).toBe(201);
    expect(mocks.clientQuery.mock.calls[3][0]).toContain("'staff'");
    expect(mocks.clientQuery.mock.calls[3][1]).toContain('2f943c8b-b376-490e-86cc-7d461cb4a802');
  });

  it('returns a conflict and rolls back when the slot is already booked', async () => {
    mocks.clientQuery
      .mockResolvedValueOnce(ok())
      .mockResolvedValueOnce(ok())
      .mockResolvedValueOnce(ok([{ id: payload.doctorId, name: 'Dr. One' }]))
      .mockRejectedValueOnce({ code: '23505' })
      .mockResolvedValueOnce(ok());

    const response = await request(app).post('/api/dashboard/appointments').send(payload);
    expect(response.status).toBe(409);
    expect(mocks.clientQuery).toHaveBeenLastCalledWith('ROLLBACK');
  });

  it('maps overlapping appointment intervals to a stable conflict response', async () => {
    mocks.clientQuery
      .mockResolvedValueOnce(ok())
      .mockResolvedValueOnce(ok())
      .mockResolvedValueOnce(ok([{ id: payload.doctorId, name: 'Dr. One' }]))
      .mockRejectedValueOnce({ code: '23P01' })
      .mockResolvedValueOnce(ok());

    const response = await request(app).post('/api/dashboard/appointments').send(payload);

    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      code: 'appointment_time_conflict',
      error: 'This doctor already has an appointment during that time',
    });
    expect(mocks.clientQuery).toHaveBeenLastCalledWith('ROLLBACK');
  });

  it('reschedules by creating a replacement and closing the old appointment', async () => {
    mocks.clientQuery
      .mockResolvedValueOnce(ok()) // BEGIN
      .mockResolvedValueOnce(ok([{ id: payload.doctorId, name: 'Dr. One' }]))
      .mockResolvedValueOnce(
        ok([{ id: 'old', customer_id: '2f943c8b-b376-490e-86cc-7d461cb4a802' }])
      )
      .mockResolvedValueOnce(ok()) // actor old relation
      .mockResolvedValueOnce(ok([{ id: 'new', status: 'scheduled', doctor_name: 'Dr. One' }]))
      .mockResolvedValueOnce(ok()) // actor new relation
      .mockResolvedValueOnce(ok()) // close old
      .mockResolvedValueOnce(ok()); // commit

    const response = await request(app)
      .patch('/api/dashboard/appointments/1c56dc8f-d41a-489d-a73e-f077fa92a3a0')
      .send({ ...payload, time: '10:30' });
    expect(response.status).toBe(200);
    expect(response.body.id).toBe('new');
    expect(mocks.clientQuery.mock.calls[6][0]).toContain("status = 'rescheduled'");
    expect(mocks.clientQuery.mock.calls[6][0]).toContain('replaced_by_appointment_id');
  });

  it('rejects invalid half-hour input before querying the database', async () => {
    const response = await request(app)
      .post('/api/dashboard/appointments')
      .send({ ...payload, time: '10:15' });
    expect(response.status).toBe(400);
    expect(mocks.connect).not.toHaveBeenCalled();
  });

  it('rejects non-ASCII digits before opening a transaction', async () => {
    const response = await request(app)
      .post('/api/dashboard/appointments')
      .send({ ...payload, patientPhone: '+٩٦٦٥٠٠٠٠٠٠٠١' });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      code: 'non_ascii_digits',
      error: 'Use digits 0-9 only.',
      field: 'body.patientPhone',
    });
    expect(mocks.connect).not.toHaveBeenCalled();
  });
});
