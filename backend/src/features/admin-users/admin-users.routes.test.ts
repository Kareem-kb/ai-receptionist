import express from 'express';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const authAdmin = vi.hoisted(() => ({
  createUser: vi.fn(),
  deleteUser: vi.fn(),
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

const actorRole = { current: 'administrator' as 'owner' | 'administrator' | 'manager' };

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  Object.assign(req, {
    user: { id: 'admin-user' },
    dashboardPerson: {
      id: 'person-admin',
      authUserId: 'admin-user',
      personType: 'administrator',
      dashboardRole: actorRole.current,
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
    authAdmin.deleteUser.mockReset();
    authAdmin.listUsers.mockReset();
    database.query.mockReset();
  });

  it('lists only dashboard users, excluding linked doctors', async () => {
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
          dashboard_role: 'administrator',
          display_name: 'Admin User',
        },
        {
          id: 'person-clinician',
          auth_user_id: 'clinician-user',
          person_type: 'doctor',
          dashboard_role: 'manager',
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
          role: 'administrator',
          createdAt: '2026-01-01T10:00:00.000Z',
          lastSignInAt: '2026-07-20T10:00:00.000Z',
          status: 'active',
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

  it('mirrors the auth user and links the person in one statement', async () => {
    authAdmin.createUser.mockResolvedValue({
      data: { user: { id: '22222222-2222-2222-2222-222222222222' } },
      error: null,
    });
    database.query.mockResolvedValue({ rows: [{ id: 'person-new' }] });

    const response = await request(app)
      .post('/admin-users')
      .send({ email: ' Manager@Clinic.com ', role: 'manager' });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      id: '22222222-2222-2222-2222-222222222222',
      personId: 'person-new',
      email: 'manager@clinic.com',
      displayName: 'manager@clinic.com',
      role: 'manager',
    });

    expect(database.query).toHaveBeenCalledTimes(1);
    const [sql, params] = database.query.mock.calls[0] as [string, unknown[]];
    // The mirror insert must be guarded, not conflict-based: a Supabase-hosted
    // auth.users rejects a bare insert on NOT NULL before any unique conflict.
    expect(sql).toContain('INSERT INTO auth.users');
    expect(sql).toContain('WHERE NOT EXISTS');
    expect(sql).not.toContain('ON CONFLICT');
    expect(sql).toContain('INSERT INTO business.people');
    expect(params).toEqual([
      '22222222-2222-2222-2222-222222222222',
      'manager@clinic.com',
      'staff',
      'manager',
    ]);
  });

  it('maps owner and administrator roles to the administrator person type', async () => {
    actorRole.current = 'owner';
    authAdmin.createUser.mockResolvedValue({
      data: { user: { id: '33333333-3333-3333-3333-333333333333' } },
      error: null,
    });
    database.query.mockResolvedValue({ rows: [{ id: 'person-owner' }] });

    const response = await request(app)
      .post('/admin-users')
      .send({ email: 'owner@clinic.com', role: 'owner' });

    expect(response.status).toBe(201);
    const [, params] = database.query.mock.calls[0] as [string, unknown[]];
    expect(params).toEqual([
      '33333333-3333-3333-3333-333333333333',
      'owner@clinic.com',
      'administrator',
      'owner',
    ]);
  });

  it('rolls back the Supabase user when the database link fails', async () => {
    authAdmin.createUser.mockResolvedValue({
      data: { user: { id: '44444444-4444-4444-4444-444444444444' } },
      error: null,
    });
    authAdmin.deleteUser.mockResolvedValue({ error: null });
    database.query.mockRejectedValue(
      Object.assign(
        new Error('insert or update on table "people" violates foreign key constraint'),
        {
          code: '23503',
        }
      )
    );

    const response = await request(app)
      .post('/admin-users')
      .send({ email: 'broken@clinic.com', role: 'manager' });

    expect(response.status).toBe(502);
    expect(response.body).toEqual({ error: 'Failed to link dashboard user to the business' });
    expect(authAdmin.deleteUser).toHaveBeenCalledWith('44444444-4444-4444-4444-444444444444');
  });

  it('rejects an invalid email before contacting Supabase', async () => {
    const response = await request(app)
      .post('/admin-users')
      .send({ email: 'not-an-email', role: 'manager' });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'Enter a valid email address' });
    expect(authAdmin.createUser).not.toHaveBeenCalled();
    expect(database.query).not.toHaveBeenCalled();
  });

  it('refuses to let a non-owner create an owner', async () => {
    actorRole.current = 'administrator';
    authAdmin.createUser.mockResolvedValue({ data: { user: { id: 'unused' } }, error: null });

    const response = await request(app)
      .post('/admin-users')
      .send({ email: 'sneaky@clinic.com', role: 'owner' });

    expect(response.status).toBe(403);
    expect(authAdmin.createUser).not.toHaveBeenCalled();
    expect(database.query).not.toHaveBeenCalled();
  });
});
