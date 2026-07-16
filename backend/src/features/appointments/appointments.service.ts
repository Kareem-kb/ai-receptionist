import type { RunnableConfig } from '@langchain/core/runnables';
import crypto from 'crypto';
import { pool } from '@/platform/database/pool.js';
import {
  CLINIC_TIME_ZONE,
  CLINIC_UTC_OFFSET,
  formatClinicTime,
  getClinicYmd,
  parseClinicExactTimeToMinutes,
  resolveClinicDateInput,
  getClinicDateParts,
} from '@/platform/time/clinic-time.js';
import {
  buildDoctorScheduleFilterSql,
  formatDoctorChoices,
  resolveDepartment,
  resolveDoctor,
} from '@/features/appointments/clinic-directory.js';
import { getIdentityPrincipal } from '@/features/identity/identity.service.js';
import { getClinicSettings } from '@/features/operations/clinic-operations.service.js';
import { clearWorkflowState, saveWorkflowState } from '@/agent/workflow-state.js';

interface DoctorRow {
  id: string;
  name: string;
  department: string;
  rank?: string;
}

interface DoctorLookup {
  rows: DoctorRow[];
  error?: string;
}

interface TrustedPatientPrincipal {
  patientPhone: string;
  customerId?: string;
  analyticsRunId?: string;
}

export interface CheckAvailabilityInput {
  mode: 'date_summary' | 'exact_time' | 'earliest';
  doctorName?: string;
  department?: string;
  date?: string;
  timeOfDay?: 'morning' | 'afternoon' | 'evening';
  exactTime?: string;
  eligibleDoctorIds?: string[];
  serviceId?: string;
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

export interface PendingActionInput { pendingActionId?: string }

const getTrustedPatientPrincipal = async (config: unknown): Promise<TrustedPatientPrincipal> => {
  const configurable = (config as { configurable?: Record<string, unknown> } | undefined)?.configurable;
  let identityVerified = configurable?.identityVerified === true;
  let patientPhone = typeof configurable?.patientPhone === 'string' ? configurable.patientPhone : undefined;
  let customerId = typeof configurable?.customerId === 'string' ? configurable.customerId : undefined;
  const channelIdentityId = typeof configurable?.channelIdentityId === 'string' ? configurable.channelIdentityId : undefined;
  if ((!identityVerified || !patientPhone) && channelIdentityId) {
    const refreshed = await getIdentityPrincipal(channelIdentityId);
    identityVerified = refreshed.verified;
    patientPhone = refreshed.patientPhone;
    customerId = refreshed.customerId;
  }
  if (!identityVerified || !patientPhone) {
    throw new Error('Verify your phone through WhatsApp before accessing or changing appointments.');
  }
  return {
    patientPhone,
    customerId,
    analyticsRunId: typeof configurable?.analyticsRunId === 'string' ? configurable.analyticsRunId : undefined,
  };
};

interface ToolTurnContext {
  conversationId: string;
  channelIdentityId?: string;
  analyticsRunId?: string;
  currentUserText: string;
}

const getToolTurnContext = (config: unknown): ToolTurnContext => {
  const configurable = (config as { configurable?: Record<string, unknown> } | undefined)?.configurable;
  const conversationId = typeof configurable?.thread_id === 'string' ? configurable.thread_id : undefined;
  if (!conversationId) throw new Error('A configured conversation is required for appointment actions.');
  return {
    conversationId,
    channelIdentityId: typeof configurable?.channelIdentityId === 'string' ? configurable.channelIdentityId : undefined,
    analyticsRunId: typeof configurable?.analyticsRunId === 'string' ? configurable.analyticsRunId : undefined,
    currentUserText: typeof configurable?.currentUserText === 'string' ? configurable.currentUserText : '',
  };
};

const actionSecret = (): string => {
  const secret = process.env.APPOINTMENT_ACTION_SECRET ?? process.env.CALENDAR_SIGNING_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === 'production') throw new Error('APPOINTMENT_ACTION_SECRET is required.');
  return 'development-only-appointment-action-secret';
};

interface SlotTokenPayload {
  doctorId: string;
  startTime: string;
  durationMinutes: number;
  serviceId?: string;
  expiresAt: number;
}

const signPayload = (encoded: string): string =>
  crypto.createHmac('sha256', actionSecret()).update(encoded).digest('base64url');

export const createSlotToken = (payload: Omit<SlotTokenPayload, 'expiresAt'>): string => {
  const complete: SlotTokenPayload = { ...payload, expiresAt: Date.now() + 15 * 60_000 };
  const encoded = Buffer.from(JSON.stringify(complete)).toString('base64url');
  return `${encoded}.${signPayload(encoded)}`;
};

export const verifySlotToken = (token: string): SlotTokenPayload => {
  const [encoded, signature] = token.split('.');
  if (!encoded || !signature) throw new Error('The selected slot token is invalid. Check availability again.');
  const expected = signPayload(encoded);
  const suppliedBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (suppliedBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(suppliedBuffer, expectedBuffer)) {
    throw new Error('The selected slot token is invalid. Check availability again.');
  }
  const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SlotTokenPayload;
  if (!payload.doctorId || !payload.startTime || !payload.durationMinutes || payload.expiresAt <= Date.now()) {
    throw new Error('The selected slot has expired. Check availability again.');
  }
  return payload;
};

export const isExplicitConfirmation = (value: string): boolean => {
  const normalized = value.trim().toLocaleLowerCase().replace(/[.!?،,]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!normalized || /\b(?:no|not|don't|do not|cancel|stop)\b|لا|مو|مش|الغ/u.test(normalized)) return false;
  return /^(?:yes|confirm|confirmed|go ahead|proceed|book it|نعم|ايوه|أيوه|اكد|أكد|تأكيد|موافق|تمام ثبت|ثبت الموعد)$/u.test(normalized);
};

const setAppointmentActorContext = async (
  client: { query: (query: string, values?: unknown[]) => Promise<unknown> },
  principal: TrustedPatientPrincipal,
  relatedAppointmentId?: string,
) => {
  await client.query(
    `SELECT
       set_config('app.actor_type', 'ai', true),
       set_config('app.ai_run_id', $1, true),
       set_config('app.related_appointment_id', $2, true)`,
    [principal.analyticsRunId ?? '', relatedAppointmentId ?? ''],
  );
};

const findDoctorRowsForName = async (doctorName: string): Promise<DoctorLookup> => {
  const resolvedDoctor = resolveDoctor(doctorName);

  if (resolvedDoctor.status === 'ambiguous') {
    return {
      rows: [],
      error: `Doctor name is ambiguous. Matching doctors: ${formatDoctorChoices(resolvedDoctor.matches)}. Ask the patient to choose one.`,
    };
  }

  if (resolvedDoctor.status === 'single') {
    if (!resolvedDoctor.match) {
      return { rows: [], error: `No doctor matched "${doctorName}".` };
    }

    const result = await pool.query<DoctorRow>(
      'SELECT id, name, department, rank FROM doctors WHERE name = $1',
      [resolvedDoctor.match.name]
    );

    return { rows: result.rows };
  }

  const result = await pool.query<DoctorRow>(
    'SELECT id, name, department, rank FROM doctors WHERE name ILIKE $1 ORDER BY name ASC',
    [`%${doctorName}%`]
  );

  if (result.rows.length > 1) {
    return {
      rows: [],
      error: `Doctor name is ambiguous. Matching doctors: ${result.rows
        .map((doctor) => `${doctor.name} (${doctor.department})`)
        .join(', ')}. Ask the patient to choose one.`,
    };
  }

  return { rows: result.rows };
};

const findSingleDoctorForBooking = async (
  doctorId?: string,
  doctorName?: string
): Promise<DoctorRow> => {
  if (doctorId) {
    const result = await pool.query<DoctorRow>(
      'SELECT id, name, department, rank FROM doctors WHERE id = $1',
      [doctorId]
    );

    if (result.rows.length === 0) {
      throw new Error(`Could not find a doctor matching ID: ${doctorId}. Please check availability again.`);
    }

    return result.rows[0];
  }

  if (!doctorName) {
    throw new Error('Missing doctorId or doctorName. Please check availability again before booking.');
  }

  const lookup = await findDoctorRowsForName(doctorName);
  if (lookup.error) throw new Error(lookup.error);
  if (lookup.rows.length === 0) {
    throw new Error(`Could not find a doctor matching the name: ${doctorName}. Please check availability again.`);
  }

  return lookup.rows[0];
};

const resolveDepartmentName = (department?: string): string | undefined => {
  if (!department) return undefined;

  const resolvedDepartment = resolveDepartment(department);
  if (resolvedDepartment.status === 'single' && resolvedDepartment.match) {
    return resolvedDepartment.match.name;
  }

  return department;
};

interface AvailabilityRow {
  start_time: Date | string;
  end_time: Date | string;
  doctor_id: string;
  doctor_name: string;
  department: string;
  doctor_rank: string;
}

let scheduleTablesAvailable: boolean | undefined;
let serviceSchedulingAvailable: boolean | undefined;
let pendingActionsAvailable: boolean | undefined;

const tableExists = async (qualifiedName: string): Promise<boolean> => {
  const result = await pool.query<{ table_name: string | null }>('SELECT to_regclass($1)::text AS table_name', [qualifiedName]);
  return Boolean(result.rows[0]?.table_name);
};

const getDuration = async (serviceId?: string): Promise<{ minutes: number; appointmentType: 'procedure' | 'assessment' }> => {
  const { settings } = await getClinicSettings();
  if (!serviceId) return { minutes: settings.default_assessment_minutes, appointmentType: 'assessment' };
  serviceSchedulingAvailable ??= await tableExists('private.service_scheduling');
  if (!serviceSchedulingAvailable) {
    return { minutes: settings.default_assessment_minutes, appointmentType: 'assessment' };
  }
  const result = await pool.query<{
    duration_minutes: number | null;
    buffer_before_minutes: number | null;
    buffer_after_minutes: number | null;
    booking_mode: 'procedure' | 'assessment';
  }>(
    `SELECT duration_minutes, buffer_before_minutes, buffer_after_minutes, booking_mode
     FROM private.service_scheduling WHERE service_id = $1`,
    [serviceId],
  );
  const row = result.rows[0];
  if (!row?.duration_minutes) return { minutes: settings.default_assessment_minutes, appointmentType: 'assessment' };
  return {
    minutes: row.duration_minutes + (row.buffer_before_minutes ?? 0) + (row.buffer_after_minutes ?? 0),
    appointmentType: row.booking_mode,
  };
};

const addDays = (ymd: string, days: number): string => {
  const value = new Date(`${ymd}T12:00:00.000${CLINIC_UTC_OFFSET}`);
  value.setUTCDate(value.getUTCDate() + days);
  return getClinicYmd(value);
};

const minuteOfDay = (value: Date | string): number => {
  const parts = getClinicDateParts(new Date(value));
  return parts.hour * 60 + parts.minute;
};

const safeLocalTime = (value: unknown, fallback: string): string =>
  typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : fallback;

const publicSlot = (row: AvailabilityRow, durationMinutes: number, serviceId?: string) => ({
  doctorId: row.doctor_id,
  doctorName: row.doctor_name,
  doctorRank: row.doctor_rank,
  department: row.department,
  date: getClinicYmd(new Date(row.start_time)),
  time: formatClinicTime(row.start_time),
  startTime: new Date(row.start_time).toISOString(),
  durationMinutes,
  slotToken: createSlotToken({
    doctorId: row.doctor_id,
    startTime: new Date(row.start_time).toISOString(),
    durationMinutes,
    serviceId,
  }),
});

// Returns structured availability. Date summaries show actual contiguous windows;
// exact and earliest modes return no more than three signed, bookable choices.
export const checkAvailability = async (input: CheckAvailabilityInput) => {
  try {
    if (input.mode === 'date_summary' && !input.date) {
      return { ok: false, status: 'missing_date', requiredField: 'date' };
    }
    if (input.mode === 'exact_time' && (!input.date || !input.exactTime)) {
      return { ok: false, status: 'missing_date_or_time', requiredFields: ['date', 'exactTime'] };
    }
    const exactMinutes = input.exactTime
      ? parseClinicExactTimeToMinutes(input.exactTime, input.timeOfDay)
      : null;
    if (input.exactTime && exactMinutes === null) {
      return { ok: false, status: 'invalid_time' };
    }
    const resolvedDate = input.date ? resolveClinicDateInput(input.date) : undefined;
    if (input.date && !resolvedDate) return { ok: false, status: 'invalid_date' };

    const { settings, source: operationsSource } = await getClinicSettings();
    const today = getClinicYmd();
    const horizonDate = addDays(today, settings.booking_horizon_days);
    const targetDate = resolvedDate ?? today;
    if (targetDate > horizonDate) {
      return { ok: false, status: 'outside_booking_horizon', bookingHorizonDays: settings.booking_horizon_days };
    }
    const searchStart = `${targetDate}T00:00:00.000${CLINIC_UTC_OFFSET}`;
    const searchEnd = input.mode === 'earliest' && !resolvedDate
      ? `${horizonDate}T23:59:59.999${CLINIC_UTC_OFFSET}`
      : `${targetDate}T23:59:59.999${CLINIC_UTC_OFFSET}`;

    const duration = await getDuration(input.serviceId);
    const operatingHours = settings.working_hours as Record<string, { open?: unknown; close?: unknown } | null>;
    const weekdayHours = operatingHours.sunday_thursday;
    const saturdayHours = operatingHours.saturday;
    const breaks = settings.break_rules as { daily?: Array<{ start?: unknown; end?: unknown }> };
    const dailyBreak = breaks.daily?.[0];
    const weekdayOpen = safeLocalTime(weekdayHours?.open, '08:00');
    const weekdayClose = safeLocalTime(weekdayHours?.close, '22:00');
    const saturdayOpen = safeLocalTime(saturdayHours?.open, '10:00');
    const saturdayClose = safeLocalTime(saturdayHours?.close, '18:00');
    const breakStart = safeLocalTime(dailyBreak?.start, '12:00');
    const breakEnd = safeLocalTime(dailyBreak?.end, '13:00');
    const namedDoctors = input.doctorName ? await findDoctorRowsForName(input.doctorName) : undefined;
    if (namedDoctors?.error) return { ok: false, status: 'ambiguous_doctor', message: namedDoctors.error };
    if (input.doctorName && !namedDoctors?.rows.length) return { ok: false, status: 'doctor_not_found' };
    const eligibleIds = new Set(input.eligibleDoctorIds ?? []);
    let doctorIds = namedDoctors?.rows.map((doctor) => doctor.id) ?? [];
    if (eligibleIds.size) doctorIds = doctorIds.length ? doctorIds.filter((id) => eligibleIds.has(id)) : [...eligibleIds];

    scheduleTablesAvailable ??= await tableExists('private.doctor_schedule_rules');
    const schedulePredicate = scheduleTablesAvailable
      ? `EXISTS (
          SELECT 1 FROM private.doctor_schedule_rules ds
          WHERE ds.doctor_id = d.id AND ds.is_active
            AND ds.day_of_week = EXTRACT(DOW FROM v.slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}')
            AND (v.slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}')::time >= ds.start_local
            AND ((v.slot_time + ($3 * INTERVAL '1 minute')) AT TIME ZONE '${CLINIC_TIME_ZONE}')::time <= ds.end_local
        )
        AND NOT EXISTS (
          SELECT 1 FROM private.clinic_closures cc
          WHERE (v.slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}')::date = cc.closed_on
        )`
      : `(${buildDoctorScheduleFilterSql('d.name', 'v.slot_time')})`;

    const values: unknown[] = [searchStart, searchEnd, duration.minutes, settings.booking_horizon_days];
    let next = 5;
    let filters = '';
    if (doctorIds.length) {
      filters += ` AND d.id = ANY($${next}::uuid[])`;
      values.push(doctorIds);
      next += 1;
    }
    const mappedDepartment = resolveDepartmentName(input.department);
    if (mappedDepartment) {
      filters += ` AND d.department = $${next}`;
      values.push(mappedDepartment);
      next += 1;
    }
    if (input.timeOfDay === 'morning') filters += ` AND EXTRACT(HOUR FROM v.slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') < 12`;
    if (input.timeOfDay === 'afternoon') filters += ` AND EXTRACT(HOUR FROM v.slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') BETWEEN 12 AND 16`;
    if (input.timeOfDay === 'evening') filters += ` AND EXTRACT(HOUR FROM v.slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') >= 17`;

    const result = await pool.query<AvailabilityRow>(
      `WITH generated_slots AS (
         SELECT slot_time
         FROM generate_series($1::timestamptz, $2::timestamptz, INTERVAL '${settings.slot_interval_minutes} minutes') slot_time
       ), valid_slots AS (
         SELECT slot_time FROM generated_slots
         WHERE slot_time > NOW()
           AND slot_time <= NOW() + ($4::int * INTERVAL '1 day')
           AND EXTRACT(DOW FROM slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') <> 5
           AND NOT (
             (slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}')::time >= TIME '${breakStart}'
             AND (slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}')::time < TIME '${breakEnd}'
           )
           AND (
             (EXTRACT(DOW FROM slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') = 6
               AND (slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}')::time >= TIME '${saturdayOpen}'
               AND ((slot_time + ($3 * INTERVAL '1 minute')) AT TIME ZONE '${CLINIC_TIME_ZONE}')::time <= TIME '${saturdayClose}')
             OR
             (EXTRACT(DOW FROM slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') BETWEEN 0 AND 4
               AND (slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}')::time >= TIME '${weekdayOpen}'
               AND ((slot_time + ($3 * INTERVAL '1 minute')) AT TIME ZONE '${CLINIC_TIME_ZONE}')::time <= TIME '${weekdayClose}')
           )
       )
       SELECT v.slot_time AS start_time,
              v.slot_time + ($3 * INTERVAL '1 minute') AS end_time,
              d.id AS doctor_id, d.name AS doctor_name, d.department, d.rank AS doctor_rank
       FROM valid_slots v CROSS JOIN doctors d
       WHERE ${schedulePredicate}
         AND NOT EXISTS (
           SELECT 1 FROM appointments a
           WHERE a.doctor_id = d.id AND a.status = 'scheduled'
             AND tstzrange(a.start_time, a.end_time, '[)') &&
                 tstzrange(v.slot_time, v.slot_time + ($3 * INTERVAL '1 minute'), '[)')
         )${filters}
       ORDER BY v.slot_time ASC, d.name ASC`,
      values,
    );

    const base = {
      ok: true,
      mode: input.mode,
      timezone: settings.timezone,
      operationsSource,
      durationMinutes: duration.minutes,
      appointmentType: duration.appointmentType,
      scope: { date: resolvedDate ?? null, timeOfDay: input.timeOfDay ?? null },
    };
    if (!result.rows.length) return { ...base, ok: false, status: 'no_available_slots', choices: [] };

    if (input.mode === 'earliest') {
      return { ...base, status: 'available', choices: result.rows.slice(0, 3).map((row) => publicSlot(row, duration.minutes, input.serviceId)) };
    }
    if (input.mode === 'exact_time') {
      const exact = result.rows.filter((row) => minuteOfDay(row.start_time) === exactMinutes);
      const choices = (exact.length
        ? exact
        : [...result.rows].sort((a, b) => Math.abs(minuteOfDay(a.start_time) - (exactMinutes ?? 0)) - Math.abs(minuteOfDay(b.start_time) - (exactMinutes ?? 0))))
        .slice(0, 3)
        .map((row) => publicSlot(row, duration.minutes, input.serviceId));
      return { ...base, ok: exact.length > 0, status: exact.length ? 'available' : 'requested_time_unavailable', choices };
    }

    const byDoctor = new Map<string, { doctorName: string; doctorRank: string; department: string; rows: AvailabilityRow[] }>();
    for (const row of result.rows) {
      const existing = byDoctor.get(row.doctor_id) ?? {
        doctorName: row.doctor_name,
        doctorRank: row.doctor_rank,
        department: row.department,
        rows: [],
      };
      existing.rows.push(row);
      byDoctor.set(row.doctor_id, existing);
    }
    const choices = [...byDoctor.values()].slice(0, 3).map((doctor) => {
      const windows: Array<{ start: string; end: string }> = [];
      for (const row of doctor.rows) {
        const last = windows.at(-1);
        const start = new Date(row.start_time);
        const end = new Date(row.end_time);
        if (last && new Date(last.end).getTime() === start.getTime()) last.end = end.toISOString();
        else windows.push({ start: start.toISOString(), end: end.toISOString() });
      }
      return {
        doctorName: doctor.doctorName,
        doctorRank: doctor.doctorRank,
        department: doctor.department,
        date: targetDate,
        slotCount: doctor.rows.length,
        windows,
      };
    });
    return { ...base, status: 'available', choices };
  } catch (error) {
    console.error('Error checking availability:', error);
    return { ok: false, status: 'system_error', choices: [] };
  }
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

const ownsBooking = async (bookingId: string, principal: TrustedPatientPrincipal): Promise<boolean> => {
  const result = await pool.query(
    `SELECT 1 FROM appointments
     WHERE id = $1 AND status = 'scheduled'
       AND (customer_id = $3 OR ($3::uuid IS NULL AND patient_phone = $2))`,
    [bookingId, principal.patientPhone, principal.customerId ?? null],
  );
  return Boolean(result.rowCount);
};

export const proposeAppointmentAction = async (input: ProposeAppointmentActionInput, config?: RunnableConfig) => {
  try {
    const principal = await getTrustedPatientPrincipal(config);
    const turn = getToolTurnContext(config);
    pendingActionsAvailable ??= await tableExists('private.pending_appointment_actions');
    if (!pendingActionsAvailable) return { ok: false, status: 'appointment_actions_not_configured' };
    if (!turn.analyticsRunId || !turn.channelIdentityId) return { ok: false, status: 'trusted_turn_context_required' };
    if ((input.actionType === 'cancel' || input.actionType === 'reschedule')
      && (!input.bookingId || !(await ownsBooking(input.bookingId, principal)))) {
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
      [turn.conversationId, turn.channelIdentityId, principal.customerId ?? null, turn.analyticsRunId, input.actionType, JSON.stringify(payload)],
    );
    if (input.rememberName && principal.customerId && payload.patientName) {
      await pool.query(
        `UPDATE private.customers SET display_name = $2, updated_at = NOW() WHERE id = $1`,
        [principal.customerId, payload.patientName],
      );
    }
    const doctor = payload.doctorId ? await findSingleDoctorForBooking(payload.doctorId) : undefined;
    await saveWorkflowState(config, { pendingActionId: inserted.rows[0].id });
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
    return { ok: false, status: 'proposal_failed', message: error instanceof Error ? error.message : String(error) };
  }
};

const loadAuthorizedPendingAction = async (
  client: { query: (query: string, values?: unknown[]) => Promise<{ rows: PendingActionRow[]; rowCount?: number | null }> },
  pendingActionId: string | null,
  expectedType: PendingActionRow['action_type'],
  principal: TrustedPatientPrincipal,
  turn: ToolTurnContext,
): Promise<PendingActionRow> => {
  if (!turn.analyticsRunId || !turn.channelIdentityId || !isExplicitConfirmation(turn.currentUserText)) {
    throw new Error('A subsequent explicit patient confirmation is required.');
  }
  const result = await client.query(
    `SELECT id, action_type, payload, proposed_ai_run_id
     FROM private.pending_appointment_actions
     WHERE ($1::uuid IS NULL OR id = $1) AND conversation_id = $2 AND channel_identity_id = $3
       AND (customer_id = $4 OR ($4::uuid IS NULL AND customer_id IS NULL))
       AND status = 'proposed' AND expires_at > NOW()
       AND proposed_ai_run_id <> $5 AND action_type = $6
     ORDER BY created_at DESC
     LIMIT 1
     FOR UPDATE`,
    [pendingActionId, turn.conversationId, turn.channelIdentityId, principal.customerId ?? null, turn.analyticsRunId, expectedType],
  );
  if (!result.rows[0]) throw new Error('The pending action is missing, expired, already used, or was not confirmed on a later turn.');
  return result.rows[0];
};

const assertNoConflict = async (
  client: { query: (query: string, values?: unknown[]) => Promise<{ rows: unknown[] }> },
  doctorId: string,
  startTime: string,
  durationMinutes: number,
) => {
  const conflict = await client.query(
    `SELECT id FROM appointments
     WHERE doctor_id = $1 AND status = 'scheduled'
       AND tstzrange(start_time, end_time, '[)') &&
           tstzrange($2::timestamptz, $2::timestamptz + ($3 * INTERVAL '1 minute'), '[)')
     LIMIT 1`,
    [doctorId, startTime, durationMinutes],
  );
  if (conflict.rows.length) throw new Error('The selected slot is no longer available.');
};

const mutationFailure = (operation: string, error: unknown) => {
  console.error(`Error ${operation} appointment:`, error);
  return { ok: false, status: 'mutation_failed', reason: error instanceof Error ? error.message : String(error) };
};

export const bookAppointment = async ({ pendingActionId }: PendingActionInput, config?: RunnableConfig) => {
  const principal = await getTrustedPatientPrincipal(config);
  const turn = getToolTurnContext(config);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const pending = await loadAuthorizedPendingAction(client as never, pendingActionId ?? null, 'book', principal, turn);
    const payload = pending.payload;
    const slot = verifySlotToken(payload.slotToken ?? '');
    await assertNoConflict(client, slot.doctorId, slot.startTime, slot.durationMinutes);
    await setAppointmentActorContext(client, principal);
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO appointments
         (doctor_id, start_time, end_time, patient_phone, patient_name, visit_reason, status, customer_id, source)
       VALUES ($1, $2, $2::timestamptz + ($3 * INTERVAL '1 minute'), $4, $5, $6, 'scheduled', $7, 'ai')
       RETURNING id`,
      [slot.doctorId, slot.startTime, slot.durationMinutes, principal.patientPhone, payload.patientName, payload.visitReason, principal.customerId ?? null],
    );
    await client.query(
      `UPDATE private.pending_appointment_actions SET status = 'consumed', consumed_at = NOW(), executed_ai_run_id = $2 WHERE id = $1`,
      [pending.id, turn.analyticsRunId],
    );
    const id = inserted.rows[0].id;
    const baseUrl = process.env.BASE_URL || 'http://localhost:3000';
    const calendarLink = `${baseUrl}/api/calendar/${id}${createSignedCalendarParams(id, payload.language)}`;
    await client.query('COMMIT');
    await clearWorkflowState(config).catch(() => undefined);
    return { ok: true, status: 'booked', appointmentId: id, calendarLink, startTime: slot.startTime };
  } catch (error) {
    await client.query('ROLLBACK');
    return mutationFailure('booking', error);
  } finally {
    client.release();
  }
};

export const cancelAppointment = async ({ pendingActionId }: PendingActionInput, config?: RunnableConfig) => {
  const principal = await getTrustedPatientPrincipal(config);
  const turn = getToolTurnContext(config);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const pending = await loadAuthorizedPendingAction(client as never, pendingActionId ?? null, 'cancel', principal, turn);
    const bookingId = pending.payload.bookingId ?? '';
    await setAppointmentActorContext(client, principal, bookingId);
    const updated = await client.query(
      `UPDATE appointments SET status = 'cancelled'
       WHERE id = $1 AND status = 'scheduled'
         AND (customer_id = $3 OR ($3::uuid IS NULL AND patient_phone = $2))
       RETURNING id`,
      [bookingId, principal.patientPhone, principal.customerId ?? null],
    );
    if (!updated.rowCount) throw new Error('The appointment is no longer active or does not belong to this patient.');
    await client.query(
      `UPDATE private.pending_appointment_actions SET status = 'consumed', consumed_at = NOW(), executed_ai_run_id = $2 WHERE id = $1`,
      [pending.id, turn.analyticsRunId],
    );
    await client.query('COMMIT');
    await clearWorkflowState(config).catch(() => undefined);
    return { ok: true, status: 'cancelled', appointmentId: bookingId };
  } catch (error) {
    await client.query('ROLLBACK');
    return mutationFailure('cancelling', error);
  } finally {
    client.release();
  }
};

export const rescheduleAppointment = async ({ pendingActionId }: PendingActionInput, config?: RunnableConfig) => {
  const principal = await getTrustedPatientPrincipal(config);
  const turn = getToolTurnContext(config);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const pending = await loadAuthorizedPendingAction(client as never, pendingActionId ?? null, 'reschedule', principal, turn);
    const payload = pending.payload;
    const oldBookingId = payload.bookingId ?? '';
    const slot = verifySlotToken(payload.slotToken ?? '');
    const owned = await client.query(
      `SELECT id FROM appointments WHERE id = $1 AND status = 'scheduled'
       AND (customer_id = $3 OR ($3::uuid IS NULL AND patient_phone = $2)) FOR UPDATE`,
      [oldBookingId, principal.patientPhone, principal.customerId ?? null],
    );
    if (!owned.rowCount) throw new Error('The original appointment is no longer active or does not belong to this patient.');
    await assertNoConflict(client, slot.doctorId, slot.startTime, slot.durationMinutes);
    await setAppointmentActorContext(client, principal, oldBookingId);
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO appointments
         (doctor_id, start_time, end_time, patient_phone, patient_name, visit_reason, status, customer_id, source)
       VALUES ($1, $2, $2::timestamptz + ($3 * INTERVAL '1 minute'), $4, $5, $6, 'scheduled', $7, 'ai')
       RETURNING id`,
      [slot.doctorId, slot.startTime, slot.durationMinutes, principal.patientPhone, payload.patientName, payload.visitReason, principal.customerId ?? null],
    );
    const newId = inserted.rows[0].id;
    await client.query(`UPDATE appointments SET status = 'rescheduled', replaced_by_appointment_id = $2 WHERE id = $1`, [oldBookingId, newId]);
    await client.query(
      `UPDATE private.pending_appointment_actions SET status = 'consumed', consumed_at = NOW(), executed_ai_run_id = $2 WHERE id = $1`,
      [pending.id, turn.analyticsRunId],
    );
    const baseUrl = process.env.BASE_URL || 'http://localhost:3000';
    const calendarLink = `${baseUrl}/api/calendar/${newId}${createSignedCalendarParams(newId, payload.language)}`;
    await client.query('COMMIT');
    await clearWorkflowState(config).catch(() => undefined);
    return { ok: true, status: 'rescheduled', appointmentId: newId, calendarLink, startTime: slot.startTime };
  } catch (error) {
    await client.query('ROLLBACK');
    return mutationFailure('rescheduling', error);
  } finally {
    client.release();
  }
};

// Fetches existing bookings for a patient.
export const getPatientBookings = async (_input: Record<string, never>, config?: RunnableConfig) => {
    const principal = await getTrustedPatientPrincipal(config);
    const patientPhone = principal.patientPhone;
    try {
      const query = `
        SELECT a.id, a.status, a.visit_reason, a.start_time, d.name as doctor_name
        FROM appointments a
        JOIN doctors d ON a.doctor_id = d.id
        WHERE (a.customer_id = $2 OR ($2::uuid IS NULL AND a.patient_phone = $1))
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
