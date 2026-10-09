import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({ query: vi.fn(), connect: vi.fn() }));
const identity = vi.hoisted(() => ({ getOrCreateChannelIdentity: vi.fn() }));

vi.mock('@/platform/database/pool.js', () => ({
  pool: { query: database.query, connect: database.connect },
}));
vi.mock('@/features/identity/identity.service.js', () => ({
  getOrCreateChannelIdentity: identity.getOrCreateChannelIdentity,
}));

import { appointmentDashboardRouter } from './appointments.routes.js';

const BOOKING_ID = 'booking-1';
const DOCTOR_ID = '1f2fbb6e-b74a-48bf-9f4e-5b9f0870809d';
const SERVICE_ID = '6f18e30a-43fb-4719-a28d-970a4f564783';
const STAFF_PERSON_ID = '11111111-1111-4111-8111-111111111111';
const START = new Date('2026-07-18T07:00:00.000Z');

const bookingRow = (status: string) => ({
  id: BOOKING_ID,
  doctor_id: DOCTOR_ID,
  patient_name: 'Sara',
  phone_ciphertext: null,
  start_time: START,
  status,
  visit_reason: 'Check-up',
  doctor_name: 'Dr. Lina',
});

const actorRole = { current: 'manager' as 'owner' | 'administrator' | 'manager' };

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  Object.assign(req, {
    dashboardPerson: {
      id: STAFF_PERSON_ID,
      authUserId: 'auth-user',
      personType: 'staff',
      dashboardRole: actorRole.current,
      displayName: 'Staff User',
    },
  });
  next();
});
app.use(appointmentDashboardRouter);

const transaction = { query: vi.fn(), release: vi.fn() };

/* Answer each statement by what it selects, so the test does not depend on
   the exact number of round trips a handler happens to make. */
const respondTo = (sql: string, status: string) => {
  if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
    return Promise.resolve({ rowCount: 0, rows: [] });
  }
  if (sql.includes('create_confirmed_booking')) {
    return Promise.resolve({ rowCount: 1, rows: [{ id: BOOKING_ID }] });
  }
  if (sql.includes('AT TIME ZONE profile.timezone')) {
    return Promise.resolve({ rowCount: 1, rows: [{ starts_at: START }] });
  }
  if (sql.includes('person.is_bookable')) {
    return Promise.resolve({ rowCount: 1, rows: [{ id: DOCTOR_ID, display_name: 'Dr. Lina' }] });
  }
  if (sql.includes('person_services')) {
    return Promise.resolve({ rowCount: 1, rows: [{ id: SERVICE_ID }] });
  }
  if (sql.includes('FROM scheduling.bookings AS booking')) {
    return Promise.resolve({ rowCount: 1, rows: [bookingRow(status)] });
  }
  return Promise.resolve({ rowCount: 1, rows: [] });
};

const validAppointment = {
  doctorId: DOCTOR_ID,
  serviceId: SERVICE_ID,
  date: '2026-07-18',
  time: '10:00',
  patientName: 'Sara',
  patientPhone: '966500000001',
  visitReason: 'Check-up',
};

beforeEach(() => {
  database.query.mockReset();
  database.connect.mockReset();
  transaction.query.mockReset();
  transaction.release.mockReset();
  identity.getOrCreateChannelIdentity.mockReset();
  database.connect.mockResolvedValue(transaction);
  identity.getOrCreateChannelIdentity.mockResolvedValue({ customerId: 'customer-1' });
  transaction.query.mockImplementation((sql: string) => respondTo(sql, 'completed'));
  process.env.IDENTITY_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  process.env.IDENTITY_HMAC_SECRET = 'identity-hmac-secret-at-least-32-characters';
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

/* Managers run the clinic day, so appointment writes are deliberately open to
   them. These tests exist so a future role guard is a conscious decision. */
describe('managers are allowed to manage appointments', () => {
  it('lets a manager complete, cancel, or mark an appointment no-show', async () => {
    for (const status of ['completed', 'cancelled', 'no_show']) {
      transaction.query.mockImplementation((sql: string) => respondTo(sql, status));

      const response = await request(app)
        .patch(`/appointments/${BOOKING_ID}/status`)
        .send({ status });

      expect(response.status).toBe(200);
      expect(response.body.status).toBe(status);
    }
  });

  it('lets a manager create an appointment', async () => {
    const response = await request(app).post('/appointments').send(validAppointment);

    expect(response.status).toBe(201);
    expect(response.body).toEqual(
      expect.objectContaining({ id: BOOKING_ID, patient_name: 'Sara', doctor_name: 'Dr. Lina' })
    );
  });

  it('lets an owner and an administrator do exactly the same', async () => {
    for (const role of ['owner', 'administrator'] as const) {
      actorRole.current = role;
      transaction.query.mockImplementation((sql: string) => respondTo(sql, 'cancelled'));

      const response = await request(app)
        .patch(`/appointments/${BOOKING_ID}/status`)
        .send({ status: 'cancelled' });

      expect(response.status).toBe(200);
    }
    actorRole.current = 'manager';
  });
});

describe('appointment writes record who performed them', () => {
  it('stores the acting dashboard person for the audit trail', async () => {
    await request(app).patch(`/appointments/${BOOKING_ID}/status`).send({ status: 'completed' });

    const actorCall = transaction.query.mock.calls.find((call) =>
      String(call[0]).includes('app.actor_person_id')
    );
    expect(actorCall).toBeDefined();
    expect(actorCall?.[1]).toEqual([STAFF_PERSON_ID]);
  });

  it('only writes a confirmed booking through the status route', async () => {
    await request(app).patch(`/appointments/${BOOKING_ID}/status`).send({ status: 'completed' });

    const statusSql = String(
      transaction.query.mock.calls.find((call) => String(call[0]).includes('WITH changed AS'))?.[0]
    );
    expect(statusSql).toContain("WHERE id = $1 AND status = 'confirmed'");
    expect(statusSql).toContain('SET status = $2');
  });
});

describe('appointment input is validated before any database work', () => {
  it('rejects a status outside the approved set without opening a transaction', async () => {
    for (const status of ['rescheduled', 'scheduled', 'DELETED', undefined]) {
      const response = await request(app)
        .patch(`/appointments/${BOOKING_ID}/status`)
        .send({ status });

      expect(response.status).toBe(400);
    }
    expect(database.connect).not.toHaveBeenCalled();
  });

  it('rejects an unusable patient phone before opening a transaction', async () => {
    const response = await request(app)
      .post('/appointments')
      .send({ ...validAppointment, patientPhone: 'not-a-phone' });

    expect(response.status).toBe(400);
    expect(database.connect).not.toHaveBeenCalled();
  });

  it('rejects an appointment with no visit reason before opening a transaction', async () => {
    const response = await request(app).post('/appointments').send({ ...validAppointment, visitReason: '' });

    expect(response.status).toBe(400);
    expect(database.connect).not.toHaveBeenCalled();
  });
});
