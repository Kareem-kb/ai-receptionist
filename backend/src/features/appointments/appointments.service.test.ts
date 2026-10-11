import { beforeEach, describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({ query: vi.fn(), connect: vi.fn() }));
const identity = vi.hoisted(() => ({ getIdentityPrincipal: vi.fn() }));
const clinic = vi.hoisted(() => ({ getClinicIdentity: vi.fn() }));
const doctors = vi.hoisted(() => ({ findSingleDoctorForBooking: vi.fn() }));

vi.mock('@/platform/database/pool.js', () => ({
  pool: { query: database.query, connect: database.connect },
}));
vi.mock('@/features/identity/identity.service.js', () => ({
  getIdentityPrincipal: identity.getIdentityPrincipal,
}));
vi.mock('@/features/clinic/clinic.service.js', () => ({
  getClinicIdentity: clinic.getClinicIdentity,
}));
vi.mock('./appointment-doctors.js', () => ({
  findSingleDoctorForBooking: doctors.findSingleDoctorForBooking,
}));

import type { AppointmentActionTokenPayload } from './appointment-safety.js';
import { createAppointmentActionToken, createSlotToken } from './appointment-safety.js';
import type { AppointmentActionContext } from './appointments.service.js';
import {
    bookAppointment,
    cancelAppointment,
    getPatientBookings,
    proposeAppointmentAction,
    rescheduleAppointment,
} from './appointments.service.js';

const CONVERSATION_ID = 'conversation-1';
const CUSTOMER_ID = 'customer-1';
const BOOKING_ID = 'booking-1';
const PATIENT_PHONE = '966500000001';
const DOCTOR_ID = '1f2fbb6e-b74a-48bf-9f4e-5b9f0870809d';
const SERVICE_ID = '6f18e30a-43fb-4719-a28d-970a4f564783';

const transaction = { query: vi.fn(), release: vi.fn() };

const verifiedContext = (overrides: Partial<AppointmentActionContext> = {}): AppointmentActionContext => ({
  conversationId: CONVERSATION_ID,
  analyticsRunId: 'run-2',
  currentUserText: 'yes',
  identityVerified: true,
  patientPhone: PATIENT_PHONE,
  customerId: CUSTOMER_ID,
  ...overrides,
});

const proposalToken = (overrides: Partial<AppointmentActionTokenPayload> = {}): string =>
  createAppointmentActionToken({
    actionType: 'cancel',
    conversationId: CONVERSATION_ID,
    customerId: CUSTOMER_ID,
    proposedAiRunId: 'run-1',
    payload: { bookingId: BOOKING_ID },
    ...overrides,
  });

const signedSlot = () =>
  createSlotToken({
    doctorId: DOCTOR_ID,
    startTime: '2026-07-18T07:00:00.000Z',
    durationMinutes: 30,
    serviceId: SERVICE_ID,
  });

beforeEach(() => {
  database.query.mockReset();
  database.connect.mockReset();
  identity.getIdentityPrincipal.mockReset();
  clinic.getClinicIdentity.mockReset();
  doctors.findSingleDoctorForBooking.mockReset();
  transaction.query.mockReset();
  transaction.release.mockReset();
  database.connect.mockResolvedValue(transaction);
  process.env.IDENTITY_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  process.env.IDENTITY_HMAC_SECRET = 'identity-hmac-secret-at-least-32-characters';
  process.env.APPOINTMENT_ACTION_SECRET = 'appointment-action-secret-at-least-32-chars';
  process.env.CALENDAR_SIGNING_SECRET = 'calendar-signing-secret-at-least-32-chars';
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('appointment identity fails closed before any booking work', () => {
  it('rejects every mutation when the caller is not verified', async () => {
    await expect(
      cancelAppointment({ pendingActionId: proposalToken() }, verifiedContext({ identityVerified: false }))
    ).rejects.toThrow(/Verify your phone/);
    await expect(
      bookAppointment({ pendingActionId: proposalToken({ actionType: 'book' }) }, verifiedContext({ identityVerified: false }))
    ).rejects.toThrow(/Verify your phone/);
    expect(database.connect).not.toHaveBeenCalled();
  });

  it('re-reads the principal from the database when the turn carries no identity', async () => {
    identity.getIdentityPrincipal.mockResolvedValue({
      verified: true,
      patientPhone: PATIENT_PHONE,
      customerId: CUSTOMER_ID,
    });
    transaction.query
      .mockResolvedValueOnce({ rowCount: 0, rows: [] })
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: BOOKING_ID }] })
      .mockResolvedValueOnce({ rowCount: 0, rows: [] });

    const result = await cancelAppointment(
      { pendingActionId: proposalToken() },
      { conversationId: CONVERSATION_ID, analyticsRunId: 'run-2', currentUserText: 'yes', channelIdentityId: 'channel-1' }
    );

    expect(identity.getIdentityPrincipal).toHaveBeenCalledWith('channel-1');
    expect(result).toEqual(expect.objectContaining({ ok: true, status: 'cancelled' }));
  });

  it('reports a proposal failure rather than throwing when verification is missing', async () => {
    const result = await proposeAppointmentAction(
      { actionType: 'cancel', bookingId: BOOKING_ID },
      verifiedContext({ identityVerified: false })
    );

    expect(result).toEqual(expect.objectContaining({ ok: false, status: 'proposal_failed' }));
    expect(database.query).not.toHaveBeenCalled();
  });
});

describe('a proposal may only reference bookings the caller owns', () => {
  it('refuses to propose cancelling or rescheduling a booking owned by someone else', async () => {
    database.query.mockResolvedValue({ rowCount: 0, rows: [] });

    for (const actionType of ['cancel', 'reschedule'] as const) {
      const result = await proposeAppointmentAction({ actionType, bookingId: 'someone-elses-booking' }, verifiedContext());

      expect(result).toEqual({ ok: false, status: 'booking_not_found_or_not_owned' });
    }

    const ownershipQuery = String(database.query.mock.calls[0]?.[0]);
    expect(ownershipQuery).toContain('customer_id = $2');
    expect(ownershipQuery).toContain("status = 'confirmed'");
  });

  it('refuses a proposal with no booking id at all', async () => {
    const result = await proposeAppointmentAction({ actionType: 'cancel' }, verifiedContext());

    expect(result).toEqual({ ok: false, status: 'booking_not_found_or_not_owned' });
    expect(database.query).not.toHaveBeenCalled();
  });
});

describe('booking proposals are bound to a signed slot', () => {
  it('requires a slot token, patient name, and visit reason', async () => {
    const result = await proposeAppointmentAction(
      { actionType: 'book', patientName: 'Sara', visitReason: 'Check-up' },
      verifiedContext()
    );

    expect(result).toEqual({ ok: false, status: 'missing_booking_fields' });
    expect(database.query).not.toHaveBeenCalled();
  });

  it('takes the doctor and time from the signed slot instead of the caller text', async () => {
    database.query.mockResolvedValueOnce({ rowCount: 0, rows: [] });
    doctors.findSingleDoctorForBooking.mockResolvedValue({ id: DOCTOR_ID, name: 'Dr. Lina' });

    const result = await proposeAppointmentAction(
      {
        actionType: 'book',
        slotToken: signedSlot(),
        patientName: '  Sara  ',
        visitReason: '  Check-up  ',
        doctorId: 'a-doctor-the-patient-invented',
        startTime: '2030-01-01T00:00:00.000Z',
      },
      verifiedContext()
    );

    expect(result).toEqual(
      expect.objectContaining({
        ok: true,
        status: 'confirmation_required',
        proposal: expect.objectContaining({
          doctorName: 'Dr. Lina',
          startTime: '2026-07-18T07:00:00.000Z',
          durationMinutes: 30,
          patientName: 'Sara',
          visitReason: 'Check-up',
        }),
      })
    );
    expect(doctors.findSingleDoctorForBooking).toHaveBeenCalledWith(DOCTOR_ID);
  });

  it('rejects a tampered slot token', async () => {
    const result = await proposeAppointmentAction(
      { actionType: 'book', slotToken: `${signedSlot()}x`, patientName: 'Sara', visitReason: 'Check-up' },
      verifiedContext()
    );

    expect(result).toEqual(expect.objectContaining({ ok: false, status: 'proposal_failed' }));
    expect(database.query).not.toHaveBeenCalled();
  });
});

describe('a confirmed proposal needs an explicit confirmation on a later turn', () => {
  it('refuses to cancel when the patient never said yes', async () => {
    await expect(
      cancelAppointment({ pendingActionId: proposalToken() }, verifiedContext({ currentUserText: 'maybe later' }))
    ).rejects.toThrow(/explicit patient confirmation/);
    expect(database.connect).not.toHaveBeenCalled();
  });

  it('refuses a proposal token issued to a different customer', async () => {
    await expect(
      cancelAppointment(
        { pendingActionId: proposalToken({ customerId: 'another-customer' }) },
        verifiedContext()
      )
    ).rejects.toThrow(/does not belong to this customer/);
    expect(database.connect).not.toHaveBeenCalled();
  });

  it('refuses a proposal token from a different conversation', async () => {
    await expect(
      cancelAppointment(
        { pendingActionId: proposalToken({ conversationId: 'another-conversation' }) },
        verifiedContext()
      )
    ).rejects.toThrow(/does not belong to this customer/);
  });

  it('refuses a confirmation made inside the same AI run that proposed it', async () => {
    await expect(
      cancelAppointment({ pendingActionId: proposalToken() }, verifiedContext({ analyticsRunId: 'run-1' }))
    ).rejects.toThrow(/not confirmed on a later turn/);
  });

  it('refuses to reuse a booking token to cancel, and vice versa', async () => {
    await expect(
      cancelAppointment({ pendingActionId: proposalToken({ actionType: 'book' }) }, verifiedContext())
    ).rejects.toThrow(/does not belong to this customer/);
    await expect(
      bookAppointment({ pendingActionId: proposalToken() }, verifiedContext())
    ).rejects.toThrow(/does not belong to this customer/);
  });

  it('refuses a tampered or expired proposal token', async () => {
    await expect(
      cancelAppointment({ pendingActionId: `${proposalToken()}x` }, verifiedContext())
    ).rejects.toThrow(/proposal is invalid/);
  });
});

describe('cancelling touches only the caller own confirmed booking', () => {
  it('scopes the update to the booking id and customer id', async () => {
    transaction.query
      .mockResolvedValueOnce({ rowCount: 0, rows: [] })
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: BOOKING_ID }] })
      .mockResolvedValueOnce({ rowCount: 0, rows: [] });

    const result = await cancelAppointment({ pendingActionId: proposalToken() }, verifiedContext());

    expect(result).toEqual({ ok: true, status: 'cancelled', appointmentId: BOOKING_ID });
    const [sql, params] = transaction.query.mock.calls[1] as [string, unknown[]];
    expect(sql).toContain("status = 'cancelled'");
    expect(sql).toContain('customer_id = $2');
    expect(sql).toContain("status = 'confirmed'");
    expect(params).toEqual([BOOKING_ID, CUSTOMER_ID]);
  });

  it('rolls back and reports a safe failure when the booking is already gone', async () => {
    transaction.query.mockResolvedValueOnce({ rowCount: 0, rows: [] });

    const result = await cancelAppointment({ pendingActionId: proposalToken() }, verifiedContext());

    expect(result).toEqual(
      expect.objectContaining({ ok: false, status: 'mutation_failed' })
    );
    expect(transaction.query).toHaveBeenCalledWith('ROLLBACK');
    expect(transaction.release).toHaveBeenCalledOnce();
  });

  it('maps a database slot conflict to a recoverable slot message', async () => {
    const conflict = Object.assign(new Error('duplicate key'), { code: '23P01' });
    transaction.query.mockRejectedValueOnce(conflict);

    const result = await rescheduleAppointment(
      { pendingActionId: proposalToken({ actionType: 'reschedule' }) },
      verifiedContext()
    );

    expect(result).toEqual(
      expect.objectContaining({ ok: false, status: 'slot_conflict' })
    );
    expect(transaction.query).toHaveBeenCalledWith('ROLLBACK');
  });
});

describe('rescheduling locks and re-checks ownership before writing', () => {
  it('refuses to reschedule a booking that is no longer owned', async () => {
    transaction.query
      .mockResolvedValueOnce({ rowCount: 0, rows: [] })
      .mockResolvedValueOnce({ rowCount: 0, rows: [] })
      .mockResolvedValueOnce({ rowCount: 0, rows: [] });

    const result = await rescheduleAppointment(
      { pendingActionId: proposalToken({ actionType: 'reschedule' }) },
      verifiedContext()
    );

    expect(result).toEqual(
      expect.objectContaining({
        ok: false,
        status: 'mutation_failed',
        reason: expect.stringContaining('no longer active or does not belong'),
      })
    );
    const [lockSql, lockParams] = transaction.query.mock.calls[1] as [string, unknown[]];
    expect(lockSql).toContain('FOR UPDATE');
    expect(lockParams).toEqual([BOOKING_ID, CUSTOMER_ID]);
  });
});

describe('booking never persists the patient phone in plaintext', () => {
  it('stores a channel-scoped hash and an encrypted value instead', async () => {
    transaction.query
      .mockResolvedValueOnce({ rowCount: 0, rows: [] })
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 'booking-new' }] })
      .mockResolvedValueOnce({ rowCount: 1, rows: [] })
      .mockResolvedValueOnce({ rowCount: 0, rows: [] });

    const result = await bookAppointment(
      { pendingActionId: proposalToken({ actionType: 'book', payload: { doctorId: DOCTOR_ID, startTime: '2026-07-18T07:00:00.000Z', serviceId: SERVICE_ID, patientName: 'Sara', visitReason: 'Check-up' } }) },
      verifiedContext()
    );

    expect(result).toEqual(
      expect.objectContaining({
        ok: true,
        status: 'booked',
        appointmentId: 'booking-new',
        calendarLink: expect.stringContaining('sig='),
      })
    );
    const [insertSql, insertParams] = transaction.query.mock.calls[1] as [string, unknown[]];
    expect(insertSql).toContain('create_confirmed_booking');
    expect(insertParams).not.toContain(PATIENT_PHONE);
    expect(JSON.stringify(insertParams)).not.toContain(PATIENT_PHONE);
    expect(insertParams[0]).toBe(DOCTOR_ID);
    expect(insertParams[3]).toBe(CUSTOMER_ID);
  });

  it('rolls back when the booking insert fails', async () => {
    transaction.query.mockRejectedValueOnce(new Error('database unavailable'));

    const result = await bookAppointment(
      { pendingActionId: proposalToken({ actionType: 'book', payload: { doctorId: DOCTOR_ID, startTime: '2026-07-18T07:00:00.000Z', serviceId: SERVICE_ID, patientName: 'Sara', visitReason: 'Check-up' } }) },
      verifiedContext()
    );

    expect(result).toEqual(expect.objectContaining({ ok: false, status: 'mutation_failed' }));
    expect(transaction.query).toHaveBeenCalledWith('ROLLBACK');
    expect(transaction.release).toHaveBeenCalledOnce();
  });
});

describe('reading a patient own bookings', () => {
  it('reports an empty list without inventing appointments', async () => {
    clinic.getClinicIdentity.mockResolvedValue({ timezone: 'Asia/Riyadh' });
    database.query.mockResolvedValueOnce({ rows: [] });

    const result = await getPatientBookings({}, verifiedContext());

    expect(result).toEqual({
      ok: true,
      status: 'no_active_appointments',
      timezone: 'Asia/Riyadh',
      appointments: [],
    });
    const [sql, params] = database.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('booking.customer_id = $1');
    expect(params).toEqual([CUSTOMER_ID]);
  });

  it('normalizes confirmed rows into scheduled appointments in the clinic timezone', async () => {
    clinic.getClinicIdentity.mockResolvedValue({ timezone: 'Asia/Riyadh' });
    database.query.mockResolvedValueOnce({
      rows: [
        {
          id: BOOKING_ID,
          start_time: new Date('2026-07-18T07:00:00.000Z'),
          doctor_name: 'Dr. Lina',
          visit_reason: 'Check-up',
          service_titles: ['Consultation', 'Cleaning'],
        },
      ],
    });

    const result = await getPatientBookings({}, verifiedContext());

    expect(result).toEqual({
      ok: true,
      status: 'appointments_found',
      timezone: 'Asia/Riyadh',
      appointments: [
        {
          appointmentId: BOOKING_ID,
          status: 'scheduled',
          doctorName: 'Dr. Lina',
          startTime: '2026-07-18T07:00:00.000Z',
          visitReason: 'Check-up',
          services: ['Consultation', 'Cleaning'],
        },
      ],
    });
  });

  it('hides the database failure from the patient-facing result', async () => {
    database.query.mockRejectedValueOnce(new Error('postgres://admin:secret@private-host'));

    const result = await getPatientBookings({}, verifiedContext());

    expect(result).toEqual({ ok: false, status: 'system_error', appointments: [] });
    expect(JSON.stringify(result)).not.toContain('secret');
  });
});
