import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/auth/auth.middleware.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/platform/auth/auth.middleware.js')>();
  return {
    ...original,
    requireAuth: (_req: express.Request, _res: express.Response, next: express.NextFunction) => {
      next();
    },
    authenticatedPerson: () => ({
      id: '11111111-1111-4111-8111-111111111111',
      authUserId: 'auth-user',
      personType: 'administrator',
      displayName: 'Clinic Admin',
    }),
    authenticatedRole: () => 'admin',
  };
});

vi.mock('@/features/clinic/clinic.service.js', () => ({
  getClinicIdentity: vi.fn().mockResolvedValue({
    name: 'Naseem Jeddah Medical Center',
    timezone: 'Asia/Riyadh',
  }),
}));

import { dashboardRouter } from './dashboard.routes.js';

const app = express();
app.use(express.json());
app.use('/api/dashboard', dashboardRouter);

describe('dashboard session contract', () => {
  it('returns the database-backed dashboard person and role', async () => {
    const response = await request(app).get('/api/dashboard/me');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      id: '11111111-1111-4111-8111-111111111111',
      displayName: 'Clinic Admin',
      personType: 'administrator',
      role: 'admin',
    });
  });

  it('returns the database-backed business name and timezone', async () => {
    const response = await request(app).get('/api/dashboard/context');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      businessName: 'Naseem Jeddah Medical Center',
      timeZone: 'Asia/Riyadh',
    });
  });
});
