import { getClinicIdentity } from '@/features/clinic/clinic.service.js';
import { encryptExternalId, hashExternalId } from '@/features/identity/identity-crypto.js';
import { getIdentityPrincipal } from '@/features/identity/identity.service.js';
import { pool } from '@/platform/database/pool.js';
import crypto from 'crypto';
import type { PoolClient } from 'pg';
import { findSingleDoctorForBooking } from './appointment-doctors.js';
import {
  createAppointmentActionToken,
  isExplicitConfirmation,
  verifyAppointmentActionToken,
  verifySlotToken,
} from './appointment-safety.js';

interface TrustedPatientPrincipal {
  patientPhone: string;
  customerId: string;
}

export interface ProposeAppointmentActionInput {
  actionType: 'book' | 'cancel' | 'reschedule';
  bookingId?: string;
  doctorId?: string;
  startTime?: string;
  slotToken?: string;
  patientName?: string;
  visitReason?: string;
  serviceId?: string;
  durationMinutes?: number;
  language?: 'en' | 'ar';
  rememberName?: boolean;
}

export interface PendingActionInput {
  pendingActionId?: string;
}

export interface AppointmentActionContext {
  conversationId?: string;
  channelIdentityId?: string;
  analyticsRunId?: string;
  currentUserText?: string;
  identityVerified?: boolean;
  patientPhone?: string;
  customerId?: string;
}

const getTrustedPatientPrincipal = async (
  context: AppointmentActionContext
): Promise<TrustedPatientPrincipal> => {
  let identityVerified = context.identityVerified === true;
  let patientPhone = context.patientPhone;
  let customerId = context.customerId;
  if ((!identityVerified || !patientPhone || !customerId) && context.channelIdentityId) {
    const refreshed = await getIdentityPrincipal(context.channelIdentityId);
    identityVerified = refreshed.verified;
    patientPhone = refreshed.patientPhone;
    customerId = refreshed.customerId;
  }
  if (!identityVerified || !patientPhone || !customerId) {
    throw new Error('Verify your phone through WhatsApp before accessing or changing bookings.');
  }
  return { patientPhone, customerId };
};

const requireTurnContext = (context: AppointmentActionContext) => {
  if (!context.conversationId || !context.analyticsRunId) {
    throw new Error('A trusted conversation and AI run are required for booking actions.');
  }
  return {
    conversationId: context.conversationId,
    analyticsRunId: context.analyticsRunId,
    currentUserText: context.currentUserText ?? '',
  };
};

const createSignedCalendarParams = (id: string, lang?: string): string => {
  const expires = Date.now() + 3 * 24 * 60 * 60 * 1000;
  const secret = process.env.CALENDAR_SIGNING_SECRET;
  if (!secret) {
    throw new Error('Server configuration error: CALENDAR_SIGNING_SECRET is missing.');
  }
  const data = `${id}:${expires}`;
  const sig = crypto.createHmac('sha256', secret).update(data).digest('hex');
  return `?expires=${expires}&sig=${sig}${lang ? `&lang=${lang}` : ''}`;
};

const ownsActiveBooking = async (bookingId: string, customerId: string): Promise<boolean> => {
  const result = await pool.query(
    `SELECT 1
     FROM scheduling.bookings
     WHERE id = $1
       AND customer_id = $2
       AND status = 'confirmed'`,
    [bookingId, customerId]
  );
  return Boolean(result.rowCount);
};

export const proposeAppointmentAction = async (
  input: ProposeAppointmentActionInput,
  context: AppointmentActionContext
) => {
  try {
    const principal = await getTrustedPatientPrincipal(context);
    const turn = requireTurnContext(context);
    if (
      (input.actionType === 'cancel' || input.actionType === 'reschedule') &&
      (!input.bookingId || !(await ownsActiveBooking(input.bookingId, principal.customerId)))
    ) {
      return { ok: false, status: 'booking_not_found_or_not_owned' };
    }

    let payload: ProposeAppointmentActionInput = { ...input };
    if (input.actionType === 'book' || input.actionType === 'reschedule') {
      if (!input.slotToken || !input.patientName?.trim() || !input.visitReason?.trim()) {
        return { ok: false, status: 'missing_booking_fields' };
      }
      const slot = verifySlotToken(input.slotToken);
      const serviceId = slot.serviceId ?? input.serviceId;
      if (!serviceId) {
        return { ok: false, status: 'service_required' };
      }
      payload = {
        ...payload,
        doctorId: slot.doctorId,
        startTime: slot.startTime,
        durationMinutes: slot.durationMinutes,
        serviceId,
        patientName: input.patientName.trim(),
        visitReason: input.visitReason.trim(),
      };
    }

    if (input.rememberName && payload.patientName) {
      await pool.query(
        `UPDATE engagement.customers
         SET display_name = $2, updated_at = now()
         WHERE id = $1`,
        [principal.customerId, payload.patientName]
      );
    }
    const doctor = payload.doctorId
      ? await findSingleDoctorForBooking(payload.doctorId)
      : undefined;
    const actionToken = createAppointmentActionToken({
      actionType: input.actionType,
      conversationId: turn.conversationId,
      customerId: principal.customerId,
      proposedAiRunId: turn.analyticsRunId,
      payload: payload as unknown as Record<string, unknown>,
    });
    return {
      ok: true,
      status: 'confirmation_required',
      pendingActionId: actionToken,
      actionType: input.actionType,
      proposal: {
        bookingId: payload.bookingId ?? null,
        doctorName: doctor?.name ?? null,
        startTime: payload.startTime ?? null,
        durationMinutes: payload.durationMinutes ?? null,
        patientName: payload.patientName ?? null,
        visitReason: payload.visitReason ?? null,
      },
    };
  } catch (error) {
    console.error('Error proposing appointment action:', error);
    return {
      ok: false,
      status: 'proposal_failed',
      message: error instanceof Error ? error.message : String(error),
    };
  }
};

const authorizeActionToken = (
  pendingActionId: string | undefined,
  expectedType: 'book' | 'cancel' | 'reschedule',
  principal: TrustedPatientPrincipal,
  context: AppointmentActionContext
): ProposeAppointmentActionInput => {
  const turn = requireTurnContext(context);
  if (!pendingActionId || !isExplicitConfirmation(turn.currentUserText)) {
    throw new Error('A subsequent explicit patient confirmation is required.');
  }
  const token = verifyAppointmentActionToken(pendingActionId);
  if (
    token.actionType !== expectedType ||
    token.customerId !== principal.customerId ||
    token.conversationId !== turn.conversationId ||
    token.proposedAiRunId === turn.analyticsRunId
  ) {
    throw new Error(
      'The proposal does not belong to this customer or was not confirmed on a later turn.'
    );
  }
  return token.payload as unknown as ProposeAppointmentActionInput;
};

const createBooking = async (
  client: PoolClient,
  payload: ProposeAppointmentActionInput,
  principal: TrustedPatientPrincipal
): Promise<string> => {
  if (
    !payload.doctorId ||
    !payload.startTime ||
    !payload.serviceId ||
    !payload.patientName ||
    !payload.visitReason
  ) {
    throw new Error('The confirmed proposal is missing required booking details.');
  }
  const inserted = await client.query<{ id: string }>(
    `SELECT scheduling.create_confirmed_booking(
       $1, $2, ARRAY[$3::uuid], $4, $5, $6, $7
     ) AS id`,
    [
      payload.doctorId,
      payload.startTime,
      payload.serviceId,
      principal.customerId,
      payload.patientName,
      hashExternalId('whatsapp', principal.patientPhone),
      encryptExternalId(principal.patientPhone),
    ]
  );
  const bookingId = inserted.rows[0].id;
  await client.query(`UPDATE scheduling.bookings SET customer_note = $2 WHERE id = $1`, [
    bookingId,
    payload.visitReason,
  ]);
  return bookingId;
};

const mutationFailure = (operation: string, error: unknown) => {
  const databaseError = error as { code?: string };
  if (databaseError.code === '23P01' || databaseError.code === '23505') {
    return {
      ok: false,
      status: 'slot_conflict',
      reason: 'The selected slot is no longer available. Check availability again.',
    };
  }
  console.error(`Error ${operation} booking:`, error);
  return {
    ok: false,
    status: 'mutation_failed',
    reason: error instanceof Error ? error.message : String(error),
  };
};

export const bookAppointment = async (
  { pendingActionId }: PendingActionInput,
  context: AppointmentActionContext
) => {
  const principal = await getTrustedPatientPrincipal(context);
  const payload = authorizeActionToken(pendingActionId, 'book', principal, context);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const id = await createBooking(client, payload, principal);
    await client.query('COMMIT');
    const baseUrl = process.env.BASE_URL || 'http://localhost:3000';
    const calendarLink = `${baseUrl}/api/calendar/${id}${createSignedCalendarParams(id, payload.language)}`;
    return {
      ok: true,
      status: 'booked',
      appointmentId: id,
      calendarLink,
      startTime: payload.startTime,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    return mutationFailure('creating', error);
  } finally {
    client.release();
  }
};

export const cancelAppointment = async (
  { pendingActionId }: PendingActionInput,
  context: AppointmentActionContext
) => {
  const principal = await getTrustedPatientPrincipal(context);
  const payload = authorizeActionToken(pendingActionId, 'cancel', principal, context);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const updated = await client.query<{ id: string }>(
      `UPDATE scheduling.bookings
       SET status = 'cancelled'
       WHERE id = $1
         AND customer_id = $2
         AND status = 'confirmed'
       RETURNING id`,
      [payload.bookingId, principal.customerId]
    );
    if (!updated.rowCount) {
      throw new Error('The booking is no longer active or does not belong to this customer.');
    }
    await client.query('COMMIT');
    return { ok: true, status: 'cancelled', appointmentId: updated.rows[0].id };
  } catch (error) {
    await client.query('ROLLBACK');
    return mutationFailure('cancelling', error);
  } finally {
    client.release();
  }
};

export const rescheduleAppointment = async (
  { pendingActionId }: PendingActionInput,
  context: AppointmentActionContext
) => {
  const principal = await getTrustedPatientPrincipal(context);
  const payload = authorizeActionToken(pendingActionId, 'reschedule', principal, context);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const owned = await client.query<{ id: string }>(
      `SELECT id
       FROM scheduling.bookings
       WHERE id = $1
         AND customer_id = $2
         AND status = 'confirmed'
       FOR UPDATE`,
      [payload.bookingId, principal.customerId]
    );
    if (!owned.rowCount) {
      throw new Error(
        'The original booking is no longer active or does not belong to this customer.'
      );
    }
    const newId = await createBooking(client, payload, principal);
    await client.query(
      `UPDATE scheduling.bookings
       SET status = 'cancelled', replaced_by_booking_id = $2
       WHERE id = $1`,
      [payload.bookingId, newId]
    );
    await client.query('COMMIT');
    const baseUrl = process.env.BASE_URL || 'http://localhost:3000';
    const calendarLink = `${baseUrl}/api/calendar/${newId}${createSignedCalendarParams(newId, payload.language)}`;
    return {
      ok: true,
      status: 'rescheduled',
      appointmentId: newId,
      calendarLink,
      startTime: payload.startTime,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    return mutationFailure('rescheduling', error);
  } finally {
    client.release();
  }
};

export const getPatientBookings = async (
  _input: Record<string, never>,
  context: AppointmentActionContext
) => {
  const principal = await getTrustedPatientPrincipal(context);
  try {
    const clinic = await getClinicIdentity();
    const result = await pool.query<{
      id: string;
      start_time: Date;
      doctor_name: string;
      visit_reason: string | null;
      service_titles: string[];
    }>(
      `SELECT
         booking.id,
         booking.starts_at AS start_time,
         person.display_name AS doctor_name,
         booking.customer_note AS visit_reason,
         array_agg(service.title ORDER BY line.ordinal) AS service_titles
       FROM scheduling.bookings AS booking
       JOIN business.people AS person ON person.id = booking.person_id
       JOIN scheduling.booking_services AS line ON line.booking_id = booking.id
       JOIN catalog.services AS service ON service.id = line.service_id
       WHERE booking.customer_id = $1
         AND booking.status = 'confirmed'
       GROUP BY booking.id, person.display_name
       ORDER BY booking.starts_at`,
      [principal.customerId]
    );
    return {
      ok: true,
      status: result.rows.length ? 'appointments_found' : 'no_active_appointments',
      timezone: clinic.timezone,
      appointments: result.rows.map((row) => ({
        appointmentId: row.id,
        status: 'scheduled',
        doctorName: row.doctor_name,
        startTime: new Date(row.start_time).toISOString(),
        visitReason: row.visit_reason,
        services: row.service_titles,
      })),
    };
  } catch (error) {
    console.error('Error fetching customer bookings:', error);
    return { ok: false, status: 'system_error', appointments: [] };
  }
};
