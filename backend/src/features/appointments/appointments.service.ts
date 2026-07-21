import crypto from 'crypto';
import { pool } from '@/platform/database/pool.js';
import { CLINIC_TIME_ZONE } from '@/platform/time/clinic-time.js';
import { getIdentityPrincipal } from '@/features/identity/identity.service.js';
import { findSingleDoctorForBooking } from './appointment-doctors.js';
import { isExplicitConfirmation, verifySlotToken } from './appointment-safety.js';

interface TrustedPatientPrincipal {
  patientPhone: string;
  customerId?: string;
  analyticsRunId?: string;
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
  const channelIdentityId = context.channelIdentityId;
  if ((!identityVerified || !patientPhone) && channelIdentityId) {
    const refreshed = await getIdentityPrincipal(channelIdentityId);
    identityVerified = refreshed.verified;
    patientPhone = refreshed.patientPhone;
    customerId = refreshed.customerId;
  }
  if (!identityVerified || !patientPhone) {
    throw new Error(
      'Verify your phone through WhatsApp before accessing or changing appointments.'
    );
  }
  return {
    patientPhone,
    customerId,
    analyticsRunId: context.analyticsRunId,
  };
};

interface ToolTurnContext {
  conversationId: string;
  channelIdentityId?: string;
  analyticsRunId?: string;
  currentUserText: string;
}

const getToolTurnContext = (context: AppointmentActionContext): ToolTurnContext => {
  const conversationId = context.conversationId;
  if (!conversationId)
    throw new Error('A configured conversation is required for appointment actions.');
  return {
    conversationId,
    channelIdentityId: context.channelIdentityId,
    analyticsRunId: context.analyticsRunId,
    currentUserText: context.currentUserText ?? '',
  };
};
const setAppointmentActorContext = async (
  client: { query: (query: string, values?: unknown[]) => Promise<unknown> },
  principal: TrustedPatientPrincipal,
  relatedAppointmentId?: string
) => {
  await client.query(
    `SELECT
       set_config('app.actor_type', 'ai', true),
       set_config('app.ai_run_id', $1, true),
       set_config('app.related_appointment_id', $2, true)`,
    [principal.analyticsRunId ?? '', relatedAppointmentId ?? '']
  );
};
let pendingActionsAvailable: boolean | undefined;

const tableExists = async (qualifiedName: string): Promise<boolean> => {
  const result = await pool.query<{ table_name: string | null }>(
    'SELECT to_regclass($1)::text AS table_name',
    [qualifiedName]
  );
  return Boolean(result.rows[0]?.table_name);
};

// Helper to create expiring signed calendar links.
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

interface PendingActionRow {
  id: string;
  action_type: 'book' | 'cancel' | 'reschedule';
  payload: ProposeAppointmentActionInput;
  proposed_ai_run_id: string;
}

const ownsBooking = async (
  bookingId: string,
  principal: TrustedPatientPrincipal
): Promise<boolean> => {
  const result = await pool.query(
    `SELECT 1 FROM appointments
     WHERE id = $1 AND status = 'scheduled'
       AND (customer_id = $3 OR (customer_id IS NULL AND patient_phone = $2))`,
    [bookingId, principal.patientPhone, principal.customerId ?? null]
  );
  return Boolean(result.rowCount);
};

export const proposeAppointmentAction = async (
  input: ProposeAppointmentActionInput,
  context: AppointmentActionContext
) => {
  try {
    const principal = await getTrustedPatientPrincipal(context);
    const turn = getToolTurnContext(context);
    pendingActionsAvailable ??= await tableExists('private.pending_appointment_actions');
    if (!pendingActionsAvailable)
      return { ok: false, status: 'appointment_actions_not_configured' };
    if (!turn.analyticsRunId || !turn.channelIdentityId)
      return { ok: false, status: 'trusted_turn_context_required' };
    if (
      (input.actionType === 'cancel' || input.actionType === 'reschedule') &&
      (!input.bookingId || !(await ownsBooking(input.bookingId, principal)))
    ) {
      return { ok: false, status: 'appointment_not_found_or_not_owned' };
    }

    let payload = { ...input };
    if (input.actionType === 'book' || input.actionType === 'reschedule') {
      if (!input.slotToken || !input.patientName?.trim() || !input.visitReason?.trim()) {
        return { ok: false, status: 'missing_booking_fields' };
      }
      const slot = verifySlotToken(input.slotToken);
      payload = {
        ...payload,
        doctorId: slot.doctorId,
        startTime: slot.startTime,
        durationMinutes: slot.durationMinutes,
        serviceId: slot.serviceId ?? input.serviceId,
        patientName: input.patientName.trim(),
        visitReason: input.visitReason.trim(),
      };
    }
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO private.pending_appointment_actions
         (conversation_id, channel_identity_id, customer_id, proposed_ai_run_id, action_type, payload, status, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'proposed', NOW() + INTERVAL '15 minutes')
       RETURNING id`,
      [
        turn.conversationId,
        turn.channelIdentityId,
        principal.customerId ?? null,
        turn.analyticsRunId,
        input.actionType,
        JSON.stringify(payload),
      ]
    );
    if (input.rememberName && principal.customerId && payload.patientName) {
      await pool.query(
        `UPDATE private.customers SET display_name = $2, updated_at = NOW() WHERE id = $1`,
        [principal.customerId, payload.patientName]
      );
    }
    const doctor = payload.doctorId
      ? await findSingleDoctorForBooking(payload.doctorId)
      : undefined;
    return {
      ok: true,
      status: 'confirmation_required',
      pendingActionId: inserted.rows[0].id,
      actionType: input.actionType,
      proposal: {
        doctorName: doctor?.name ?? null,
        startTime: payload.startTime ?? null,
        durationMinutes: payload.durationMinutes ?? null,
        patientName: payload.patientName ?? null,
        visitReason: payload.visitReason ?? null,
      },
    };
  } catch (error) {
    return {
      ok: false,
      status: 'proposal_failed',
      message: error instanceof Error ? error.message : String(error),
    };
  }
};

const loadAuthorizedPendingAction = async (
  client: {
    query: (
      query: string,
      values?: unknown[]
    ) => Promise<{ rows: PendingActionRow[]; rowCount?: number | null }>;
  },
  pendingActionId: string | null,
  expectedType: PendingActionRow['action_type'],
  principal: TrustedPatientPrincipal,
  turn: ToolTurnContext
): Promise<PendingActionRow> => {
  if (
    !turn.analyticsRunId ||
    !turn.channelIdentityId ||
    !isExplicitConfirmation(turn.currentUserText)
  ) {
    throw new Error('A subsequent explicit patient confirmation is required.');
  }
  const result = await client.query(
    `SELECT id, action_type, payload, proposed_ai_run_id
     FROM private.pending_appointment_actions
     WHERE ($1::uuid IS NULL OR id = $1) AND conversation_id = $2 AND channel_identity_id = $3
       AND (customer_id = $4 OR customer_id IS NULL)
       AND status = 'proposed' AND expires_at > NOW()
       AND proposed_ai_run_id <> $5 AND action_type = $6
     ORDER BY created_at DESC
     LIMIT 1
     FOR UPDATE`,
    [
      pendingActionId,
      turn.conversationId,
      turn.channelIdentityId,
      principal.customerId ?? null,
      turn.analyticsRunId,
      expectedType,
    ]
  );
  if (!result.rows[0])
    throw new Error(
      'The pending action is missing, expired, already used, or was not confirmed on a later turn.'
    );
  return result.rows[0];
};

const assertNoConflict = async (
  client: { query: (query: string, values?: unknown[]) => Promise<{ rows: unknown[] }> },
  doctorId: string,
  startTime: string,
  durationMinutes: number
) => {
  const conflict = await client.query(
    `SELECT id FROM appointments
     WHERE doctor_id = $1 AND status = 'scheduled'
       AND tstzrange(start_time, end_time, '[)') &&
           tstzrange($2::timestamptz, $2::timestamptz + ($3 * INTERVAL '1 minute'), '[)')
     LIMIT 1`,
    [doctorId, startTime, durationMinutes]
  );
  if (conflict.rows.length) throw new Error('The selected slot is no longer available.');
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
  console.error(`Error ${operation} appointment:`, error);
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
  const turn = getToolTurnContext(context);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const pending = await loadAuthorizedPendingAction(
      client as never,
      pendingActionId ?? null,
      'book',
      principal,
      turn
    );
    const payload = pending.payload;
    const slot = verifySlotToken(payload.slotToken ?? '');
    await assertNoConflict(client, slot.doctorId, slot.startTime, slot.durationMinutes);
    await setAppointmentActorContext(client, principal);
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO appointments
         (doctor_id, start_time, end_time, patient_phone, patient_name, visit_reason, status, customer_id, source)
       VALUES ($1, $2, $2::timestamptz + ($3 * INTERVAL '1 minute'), $4, $5, $6, 'scheduled', $7, 'ai')
       RETURNING id`,
      [
        slot.doctorId,
        slot.startTime,
        slot.durationMinutes,
        principal.patientPhone,
        payload.patientName,
        payload.visitReason,
        principal.customerId ?? null,
      ]
    );
    await client.query(
      `UPDATE private.pending_appointment_actions SET status = 'consumed', consumed_at = NOW(), executed_ai_run_id = $2 WHERE id = $1`,
      [pending.id, turn.analyticsRunId]
    );
    const id = inserted.rows[0].id;
    const baseUrl = process.env.BASE_URL || 'http://localhost:3000';
    const calendarLink = `${baseUrl}/api/calendar/${id}${createSignedCalendarParams(id, payload.language)}`;
    await client.query('COMMIT');
    return {
      ok: true,
      status: 'booked',
      appointmentId: id,
      calendarLink,
      startTime: slot.startTime,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    return mutationFailure('booking', error);
  } finally {
    client.release();
  }
};

export const cancelAppointment = async (
  { pendingActionId }: PendingActionInput,
  context: AppointmentActionContext
) => {
  const principal = await getTrustedPatientPrincipal(context);
  const turn = getToolTurnContext(context);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const pending = await loadAuthorizedPendingAction(
      client as never,
      pendingActionId ?? null,
      'cancel',
      principal,
      turn
    );
    const bookingId = pending.payload.bookingId ?? '';
    await setAppointmentActorContext(client, principal, bookingId);
    const updated = await client.query(
      `UPDATE appointments SET status = 'cancelled'
       WHERE id = $1 AND status = 'scheduled'
         AND (customer_id = $3 OR (customer_id IS NULL AND patient_phone = $2))
       RETURNING id`,
      [bookingId, principal.patientPhone, principal.customerId ?? null]
    );
    if (!updated.rowCount)
      throw new Error('The appointment is no longer active or does not belong to this patient.');
    await client.query(
      `UPDATE private.pending_appointment_actions SET status = 'consumed', consumed_at = NOW(), executed_ai_run_id = $2 WHERE id = $1`,
      [pending.id, turn.analyticsRunId]
    );
    await client.query('COMMIT');
    return { ok: true, status: 'cancelled', appointmentId: bookingId };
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
  const turn = getToolTurnContext(context);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const pending = await loadAuthorizedPendingAction(
      client as never,
      pendingActionId ?? null,
      'reschedule',
      principal,
      turn
    );
    const payload = pending.payload;
    const oldBookingId = payload.bookingId ?? '';
    const slot = verifySlotToken(payload.slotToken ?? '');
    const owned = await client.query(
      `SELECT id FROM appointments WHERE id = $1 AND status = 'scheduled'
       AND (customer_id = $3 OR (customer_id IS NULL AND patient_phone = $2)) FOR UPDATE`,
      [oldBookingId, principal.patientPhone, principal.customerId ?? null]
    );
    if (!owned.rowCount)
      throw new Error(
        'The original appointment is no longer active or does not belong to this patient.'
      );
    await assertNoConflict(client, slot.doctorId, slot.startTime, slot.durationMinutes);
    await setAppointmentActorContext(client, principal, oldBookingId);
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO appointments
         (doctor_id, start_time, end_time, patient_phone, patient_name, visit_reason, status, customer_id, source)
       VALUES ($1, $2, $2::timestamptz + ($3 * INTERVAL '1 minute'), $4, $5, $6, 'scheduled', $7, 'ai')
       RETURNING id`,
      [
        slot.doctorId,
        slot.startTime,
        slot.durationMinutes,
        principal.patientPhone,
        payload.patientName,
        payload.visitReason,
        principal.customerId ?? null,
      ]
    );
    const newId = inserted.rows[0].id;
    await client.query(
      `UPDATE appointments SET status = 'rescheduled', replaced_by_appointment_id = $2 WHERE id = $1`,
      [oldBookingId, newId]
    );
    await client.query(
      `UPDATE private.pending_appointment_actions SET status = 'consumed', consumed_at = NOW(), executed_ai_run_id = $2 WHERE id = $1`,
      [pending.id, turn.analyticsRunId]
    );
    const baseUrl = process.env.BASE_URL || 'http://localhost:3000';
    const calendarLink = `${baseUrl}/api/calendar/${newId}${createSignedCalendarParams(newId, payload.language)}`;
    await client.query('COMMIT');
    return {
      ok: true,
      status: 'rescheduled',
      appointmentId: newId,
      calendarLink,
      startTime: slot.startTime,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    return mutationFailure('rescheduling', error);
  } finally {
    client.release();
  }
};

// Fetches existing bookings for a patient.
export const getPatientBookings = async (
  _input: Record<string, never>,
  context: AppointmentActionContext
) => {
  const principal = await getTrustedPatientPrincipal(context);
  const patientPhone = principal.patientPhone;
  try {
    const query = `
        SELECT a.id, a.status, a.visit_reason, a.start_time, d.name as doctor_name
        FROM appointments a
        JOIN doctors d ON a.doctor_id = d.id
        WHERE (a.customer_id = $2 OR (a.customer_id IS NULL AND a.patient_phone = $1))
          AND a.status = 'scheduled'
        ORDER BY a.start_time ASC
      `;
    const result = await pool.query(query, [patientPhone, principal.customerId ?? null]);

    return {
      ok: true,
      status: result.rows.length ? 'appointments_found' : 'no_active_appointments',
      timezone: CLINIC_TIME_ZONE,
      appointments: result.rows.map((row) => ({
        appointmentId: row.id,
        status: row.status,
        doctorName: row.doctor_name,
        startTime: new Date(row.start_time).toISOString(),
        visitReason: row.visit_reason,
      })),
    };
  } catch (error) {
    console.error('Error fetching patient bookings:', error);
    return { ok: false, status: 'system_error', appointments: [] };
  }
};
