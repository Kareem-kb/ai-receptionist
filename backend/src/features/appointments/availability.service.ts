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
import { buildDoctorScheduleFilterSql } from './clinic-directory.js';
import { findDoctorRowsForName, resolveDepartmentName } from './appointment-doctors.js';
import { createSlotToken } from './appointment-safety.js';
import { getClinicSettings } from '@/features/clinic/clinic.service.js';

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

const tableExists = async (qualifiedName: string): Promise<boolean> => {
  const result = await pool.query<{ table_name: string | null }>(
    'SELECT to_regclass($1)::text AS table_name',
    [qualifiedName]
  );
  return Boolean(result.rows[0]?.table_name);
};

const getDuration = async (
  serviceId?: string
): Promise<{ minutes: number; appointmentType: 'procedure' | 'assessment' }> => {
  const { settings } = await getClinicSettings();
  if (!serviceId)
    return { minutes: settings.default_assessment_minutes, appointmentType: 'assessment' };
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
    [serviceId]
  );
  const row = result.rows[0];
  if (!row?.duration_minutes)
    return { minutes: settings.default_assessment_minutes, appointmentType: 'assessment' };
  return {
    minutes:
      row.duration_minutes + (row.buffer_before_minutes ?? 0) + (row.buffer_after_minutes ?? 0),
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
      return {
        ok: false,
        status: 'outside_booking_horizon',
        bookingHorizonDays: settings.booking_horizon_days,
      };
    }
    const searchStart = `${targetDate}T00:00:00.000${CLINIC_UTC_OFFSET}`;
    const searchEnd =
      input.mode === 'earliest' && !resolvedDate
        ? `${horizonDate}T23:59:59.999${CLINIC_UTC_OFFSET}`
        : `${targetDate}T23:59:59.999${CLINIC_UTC_OFFSET}`;

    const duration = await getDuration(input.serviceId);
    const operatingHours = settings.working_hours as Record<
      string,
      { open?: unknown; close?: unknown } | null
    >;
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
    const namedDoctors = input.doctorName
      ? await findDoctorRowsForName(input.doctorName)
      : undefined;
    if (namedDoctors?.error)
      return { ok: false, status: 'ambiguous_doctor', message: namedDoctors.error };
    if (input.doctorName && !namedDoctors?.rows.length)
      return { ok: false, status: 'doctor_not_found' };
    const eligibleIds = new Set(input.eligibleDoctorIds ?? []);
    let doctorIds = namedDoctors?.rows.map((doctor) => doctor.id) ?? [];
    if (eligibleIds.size)
      doctorIds = doctorIds.length
        ? doctorIds.filter((id) => eligibleIds.has(id))
        : [...eligibleIds];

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

    const values: unknown[] = [
      searchStart,
      searchEnd,
      duration.minutes,
      settings.booking_horizon_days,
    ];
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
    if (input.timeOfDay === 'morning')
      filters += ` AND EXTRACT(HOUR FROM v.slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') < 12`;
    if (input.timeOfDay === 'afternoon')
      filters += ` AND EXTRACT(HOUR FROM v.slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') BETWEEN 12 AND 16`;
    if (input.timeOfDay === 'evening')
      filters += ` AND EXTRACT(HOUR FROM v.slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') >= 17`;

    const result = await pool.query<AvailabilityRow>(
      `WITH generated_slots AS (
         SELECT slot_time
         FROM generate_series($1::timestamptz, $2::timestamptz, INTERVAL '${settings.slot_interval_minutes} minutes') slot_time
       ), valid_slots AS (
         SELECT slot_time FROM generated_slots
         WHERE slot_time > NOW()
           AND slot_time <= NOW() + ($4::int * INTERVAL '1 day')
           AND (slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}')::date =
               ((slot_time + ($3 * INTERVAL '1 minute')) AT TIME ZONE '${CLINIC_TIME_ZONE}')::date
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
      values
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
    if (!result.rows.length)
      return { ...base, ok: false, status: 'no_available_slots', choices: [] };

    if (input.mode === 'earliest') {
      return {
        ...base,
        status: 'available',
        choices: result.rows
          .slice(0, 3)
          .map((row) => publicSlot(row, duration.minutes, input.serviceId)),
      };
    }
    if (input.mode === 'exact_time') {
      const exact = result.rows.filter((row) => minuteOfDay(row.start_time) === exactMinutes);
      const choices = (
        exact.length
          ? exact
          : [...result.rows].sort(
              (a, b) =>
                Math.abs(minuteOfDay(a.start_time) - (exactMinutes ?? 0)) -
                Math.abs(minuteOfDay(b.start_time) - (exactMinutes ?? 0))
            )
      )
        .slice(0, 3)
        .map((row) => publicSlot(row, duration.minutes, input.serviceId));
      return {
        ...base,
        ok: exact.length > 0,
        status: exact.length ? 'available' : 'requested_time_unavailable',
        choices,
      };
    }

    const byDoctor = new Map<
      string,
      { doctorName: string; doctorRank: string; department: string; rows: AvailabilityRow[] }
    >();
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
