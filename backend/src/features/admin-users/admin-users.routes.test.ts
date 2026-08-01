import express from 'express';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const authAdmin = vi.hoisted(() => ({
  createUser: vi.fn(),
  listUsers: vi.fn(),
}));
const database = vi.hoisted(() => ({ query: vi.fn() }));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ auth: { admin: authAdmin } }),
}));
vi.mock('@/platform/database/pool.js', () => ({
  pool: { query: database.query },
}));

import { adminUsersRouter } from './admin-users.routes.js';

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  Object.assign(req, {
    user: { id: 'admin-user' },
    dashboardPerson: {
      id: 'person-admin',
      authUserId: 'admin-user',
      personType: 'administrator',
      displayName: 'Admin User',
    },
  });
  next();
});
app.use(adminUsersRouter);

describe('admin users routes', () => {
  beforeAll(() => {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SECRET_KEY = 'sb_secret_test';
  });

  beforeEach(() => {
    authAdmin.createUser.mockReset();
    authAdmin.listUsers.mockReset();
    database.query.mockReset();
  });

  it('lists only Auth users linked to business people', async () => {
    authAdmin.listUsers.mockResolvedValue({
      data: {
        users: [
          {
            id: 'admin-user',
            email: 'admin@clinic.com',
            app_metadata: { role: 'admin' },
            user_metadata: { private_note: 'must not be returned' },
            created_at: '2026-01-01T10:00:00.000Z',
            last_sign_in_at: '2026-07-20T10:00:00.000Z',
          },
          {
            id: 'clinician-user',
            email: 'doctor@clinic.com',
            app_metadata: { role: 'clinician' },
            created_at: '2026-02-01T10:00:00.000Z',
            last_sign_in_at: null,
          },
          {
            id: 'patient-user',
            email: 'patient@example.com',
            app_metadata: { role: 'patient' },
            created_at: '2026-03-01T10:00:00.000Z',
          },
        ],
        total: 3,
      },
      error: null,
    });
    database.query.mockResolvedValue({
      rows: [
        {
          id: 'person-admin',
          auth_user_id: 'admin-user',
          person_type: 'administrator',
          display_name: 'Admin User',
        },
        {
          id: 'person-clinician',
          auth_user_id: 'clinician-user',
          person_type: 'doctor',
          display_name: 'Doctor User',
        },
      ],
    });

    const response = await request(app).get('/admin-users');

    expect(response.status).toBe(200);
    expect(authAdmin.listUsers).toHaveBeenCalledWith({ page: 1, perPage: 1000 });
    expect(response.body).toEqual({
      users: [
        {
          id: 'admin-user',
          personId: 'person-admin',
          email: 'admin@clinic.com',
          displayName: 'Admin User',
          personType: 'administrator',
          role: 'admin',
          createdAt: '2026-01-01T10:00:00.000Z',
          lastSignInAt: '2026-07-20T10:00:00.000Z',
          status: 'active',
        },
        {
          id: 'clinician-user',
          personId: 'person-clinician',
          email: 'doctor@clinic.com',
          displayName: 'Doctor User',
          personType: 'doctor',
          role: 'clinician',
          createdAt: '2026-02-01T10:00:00.000Z',
          lastSignInAt: null,
          status: 'never_signed_in',
        },
      ],
    });
    expect(JSON.stringify(response.body)).not.toContain('private_note');
    expect(JSON.stringify(response.body)).not.toContain('patient@example.com');
  });

  it('returns a gateway error when Supabase cannot list users', async () => {
    authAdmin.listUsers.mockResolvedValue({
      data: { users: [] },
      error: { message: 'Auth service unavailable' },
    });

    const response = await request(app).get('/admin-users');

    expect(response.status).toBe(502);
    expect(response.body).toEqual({ error: 'Failed to list dashboard users' });
  });
});
