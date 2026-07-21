import { readFile } from 'node:fs/promises';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  poolQuery: vi.fn(),
  clientQuery: vi.fn(),
  connect: vi.fn(),
  release: vi.fn(),
  verifySlotToken: vi.fn(),
  isExplicitConfirmation: vi.fn(),
}));

vi.mock('@/platform/database/pool.js', () => ({
  pool: {
    query: mocks.poolQuery,
    connect: mocks.connect,
  },
}));

vi.mock('@/features/identity/identity.service.js', () => ({
  getIdentityPrincipal: vi.fn(),
}));

vi.mock('./appointment-safety.js', () => ({
  verifySlotToken: mocks.verifySlotToken,
  isExplicitConfirmation: mocks.isExplicitConfirmation,
}));

vi.mock('./appointment-doctors.js', () => ({
  findSingleDoctorForBooking: vi.fn(),
}));

import {
  bookAppointment,
  getPatientBookings,
  proposeAppointmentAction,
} from './appointments.service.js';

const serviceSource = await readFile(new URL('./appointments.service.ts', import.meta.url), 'utf8');

const pendingActionId = 'c1a93370-fb10-46a1-afb2-838f5db4f73d';
const context = {
  conversationId: '523ca553-70c7-48f4-a998-498034c83bb0',
  channelIdentityId: 'a2c282df-d6b6-4f2b-9c6c-c2974152c68b',
  analyticsRunId: '569885dd-73e3-4dd8-b6f9-9337bfa06040',
  currentUserText: 'yes',
  identityVerified: true,
  patientPhone: '+966500000001',
  customerId: '06bed87f-0396-4e0b-938c-ed8e2c4427f9',
};

describe('appointment mutation database conflicts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connect.mockResolvedValue({ query: mocks.clientQuery, release: mocks.release });
    mocks.isExplicitConfirmation.mockReturnValue(true);
    mocks.verifySlotToken.mockReturnValue({
      doctorId: '6afc38a0-8fb7-47ce-bedd-6826434842ca',
      startTime: '2026-08-02T07:00:00.000Z',
      durationMinutes: 60,
    });
  });

  it('returns a stable slot conflict when the exclusion constraint wins a booking race', async () => {
    mocks.clientQuery.mockImplementation(async (query: string) => {
      if (query === 'BEGIN' || query === 'ROLLBACK') return { rows: [], rowCount: 0 };
      if (query.includes('FROM private.pending_appointment_actions')) {
        return {
          rows: [
            {
              id: pendingActionId,
              action_type: 'book',
              payload: {
                slotToken: 'trusted-slot-token',
                patientName: 'Test Patient',
                visitReason: 'Routine consultation',
              },
              proposed_ai_run_id: '67e33793-c103-42f0-9cff-17d2e93a11ea',
            },
          ],
          rowCount: 1,
        };
      }
      if (query.includes('SELECT id FROM appointments')) return { rows: [], rowCount: 0 };
      if (query.includes("set_config('app.actor_type'")) return { rows: [], rowCount: 1 };
      if (query.includes('INSERT INTO appointments')) {
        throw Object.assign(new Error('conflicting key value violates exclusion constraint'), {
          code: '23P01',
        });
      }
      throw new Error(`Unexpected query: ${query}`);
    });

    const result = await bookAppointment({ pendingActionId }, context);

    expect(result).toEqual({
      ok: false,
      status: 'slot_conflict',
      reason: 'The selected slot is no longer available. Check availability again.',
    });
    expect(mocks.clientQuery).toHaveBeenCalledWith('ROLLBACK');
    expect(mocks.release).toHaveBeenCalledOnce();
  });
});

describe('legacy appointment ownership', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uses customer ownership first and phone only for NULL-customer legacy rows everywhere', () => {
    const ownsBooking = serviceSource.slice(
      serviceSource.indexOf('const ownsBooking'),
      serviceSource.indexOf('export const proposeAppointmentAction')
    );
    const proposal = serviceSource.slice(
      serviceSource.indexOf('export const proposeAppointmentAction'),
      serviceSource.indexOf('const loadAuthorizedPendingAction')
    );
    const pendingAuthorization = serviceSource.slice(
      serviceSource.indexOf('const loadAuthorizedPendingAction'),
      serviceSource.indexOf('const assertNoConflict')
    );
    const cancellation = serviceSource.slice(
      serviceSource.indexOf('export const cancelAppointment'),
      serviceSource.indexOf('export const rescheduleAppointment')
    );
    const reschedule = serviceSource.slice(
      serviceSource.indexOf('export const rescheduleAppointment'),
      serviceSource.indexOf('// Fetches existing bookings')
    );
    const list = serviceSource.slice(serviceSource.indexOf('export const getPatientBookings'));

    expect(ownsBooking).toContain(
      '(customer_id = $3 OR (customer_id IS NULL AND patient_phone = $2))'
    );
    expect(proposal).toContain('await ownsBooking(input.bookingId, principal)');
    expect(cancellation).toContain(
      '(customer_id = $3 OR (customer_id IS NULL AND patient_phone = $2))'
    );
    expect(reschedule).toContain(
      '(customer_id = $3 OR (customer_id IS NULL AND patient_phone = $2))'
    );
    expect(list).toContain(
      '(a.customer_id = $2 OR (a.customer_id IS NULL AND a.patient_phone = $1))'
    );
    expect(pendingAuthorization).toContain('(customer_id = $4 OR customer_id IS NULL)');

    expect(serviceSource).not.toContain('$3::uuid IS NULL AND patient_phone');
    expect(serviceSource).not.toContain('$2::uuid IS NULL AND a.patient_phone');
  });

  it('lets a verified customer propose a change to a phone-matched legacy row', async () => {
    mocks.poolQuery.mockImplementation(async (query: string, values?: unknown[]) => {
      if (query.includes('to_regclass')) {
        return { rows: [{ table_name: 'private.pending_appointment_actions' }], rowCount: 1 };
      }
      if (query.includes('SELECT 1 FROM appointments')) {
        expect(query).toContain(
          '(customer_id = $3 OR (customer_id IS NULL AND patient_phone = $2))'
        );
        expect(values).toEqual([
          '1d53a466-bcb2-4554-a4a8-53beb3687e72',
          context.patientPhone,
          context.customerId,
        ]);
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (query.includes('INSERT INTO private.pending_appointment_actions')) {
        return { rows: [{ id: pendingActionId }], rowCount: 1 };
      }
      throw new Error(`Unexpected query: ${query}`);
    });

    const result = await proposeAppointmentAction(
      {
        actionType: 'cancel',
        bookingId: '1d53a466-bcb2-4554-a4a8-53beb3687e72',
      },
      context
    );

    expect(result).toEqual(
      expect.objectContaining({
        ok: true,
        status: 'confirmation_required',
        actionType: 'cancel',
      })
    );
  });

  it('includes phone-matched NULL-customer rows when a verified customer lists bookings', async () => {
    mocks.poolQuery.mockImplementation(async (query: string, values?: unknown[]) => {
      expect(query).toContain(
        '(a.customer_id = $2 OR (a.customer_id IS NULL AND a.patient_phone = $1))'
      );
      expect(values).toEqual([context.patientPhone, context.customerId]);
      return {
        rows: [
          {
            id: 'legacy-appointment',
            status: 'scheduled',
            visit_reason: 'Routine consultation',
            start_time: '2026-08-02T07:00:00.000Z',
            doctor_name: 'Dr. One',
          },
        ],
        rowCount: 1,
      };
    });

    const result = await getPatientBookings({}, context);

    expect(result).toEqual(
      expect.objectContaining({
        ok: true,
        status: 'appointments_found',
        appointments: [expect.objectContaining({ appointmentId: 'legacy-appointment' })],
      })
    );
  });
});
