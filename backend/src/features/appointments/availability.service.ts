import { getClinicSettings } from '@/features/clinic/clinic.service.js';
import { pool } from '@/platform/database/pool.js';
import {
  addDaysToYmd,
  formatClinicTime,
  getClinicYmd,
  parseClinicExactTimeToMinutes,
  resolveClinicDateInput,
} from '@/platform/time/clinic-time.js';
import { findDoctorRowsForName, resolveDepartmentName } from './appointment-doctors.js';
import { createSlotToken } from './appointment-safety.js';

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
  slot_minute: number;
  doctor_id: string;
  doctor_name: string;
  department: string;
  doctor_rank: string | null;
}

interface AvailabilitySummaryRow {
  doctor_id: string;
  doctor_name: string;
  department: string;
  doctor_rank: string | null;
  slot_count: number | string;
  windows: Array<{ start: string; end: string }>;
}

interface ServiceSchedule {
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
}

const getServiceSchedule = async (serviceId: string): Promise<ServiceSchedule | null> => {
  const result = await pool.query<{
    duration_minutes: number;
    buffer_before_minutes: number;
    buffer_after_minutes: number;
  }>(
    `SELECT duration_minutes, buffer_before_minutes, buffer_after_minutes
     FROM catalog.services
     WHERE id = $1 AND publication_status = 'approved'`,
    [serviceId]
  );
  if (!result.rowCount) return null;
  return {
    durationMinutes: result.rows[0].duration_minutes,
    bufferBeforeMinutes: result.rows[0].buffer_before_minutes,
    bufferAfterMinutes: result.rows[0].buffer_after_minutes,
  };
};

const publicSlot = (
  row: AvailabilityRow,
  service: ServiceSchedule,
  serviceId: string,
  timeZone: string
) => {
  const start = new Date(row.start_time);
  const startTime = start.toISOString();
  return {
    doctorId: row.doctor_id,
    doctorName: row.doctor_name,
    doctorRank: row.doctor_rank,
    department: row.department,
    date: getClinicYmd(start, timeZone),
    time: formatClinicTime(start, timeZone),
    startTime,
    durationMinutes: service.durationMinutes,
    slotToken: createSlotToken({
      doctorId: row.doctor_id,
      startTime,
      durationMinutes: service.durationMinutes,
      serviceId,
    }),
  };
};

export const checkAvailability = async (input: CheckAvailabilityInput) => {
  try {
    if (!input.serviceId) {
      return {
        ok: false,
        status: 'service_required',
        message: 'Resolve an approved catalog service before checking bookable slots.',
        choices: [],
      };
    }
    if (input.mode === 'date_summary' && !input.date) {
      return { ok: false, status: 'missing_date', requiredField: 'date' };
    }
    if (input.mode === 'exact_time' && (!input.date || !input.exactTime)) {
      return { ok: false, status: 'missing_date_or_time', requiredFields: ['date', 'exactTime'] };
    }
    const { settings } = await getClinicSettings();
    const exactMinutes = input.exactTime
      ? parseClinicExactTimeToMinutes(input.exactTime, input.timeOfDay)
      : null;
    if (input.exactTime && exactMinutes === null) {
      return { ok: false, status: 'invalid_time' };
    }
    const resolvedDate = input.date
      ? resolveClinicDateInput(input.date, new Date(), settings.timezone)
      : undefined;
    if (input.date && !resolvedDate) return { ok: false, status: 'invalid_date' };

    const serviceId = input.serviceId;
    const service = await getServiceSchedule(serviceId);
    if (!service) {
      return { ok: false, status: 'service_not_approved', choices: [] };
    }
    const today = getClinicYmd(new Date(), settings.timezone);
    const horizonDate = addDaysToYmd(today, settings.booking_horizon_days);
    const targetDate = resolvedDate ?? today;
    if (targetDate > horizonDate) {
      return {
        ok: false,
        status: 'outside_booking_horizon',
        bookingHorizonDays: settings.booking_horizon_days,
        choices: [],
      };
    }
    const searchEnd = input.mode === 'earliest' && !resolvedDate ? horizonDate : targetDate;

    const namedDoctors = input.doctorName
      ? await findDoctorRowsForName(input.doctorName)
      : undefined;
    if (namedDoctors?.error) {
      return { ok: false, status: 'ambiguous_doctor', message: namedDoctors.error, choices: [] };
    }
    if (input.doctorName && !namedDoctors?.rows.length) {
      return { ok: false, status: 'doctor_not_found', choices: [] };
    }

    const eligibleIds = new Set(input.eligibleDoctorIds ?? []);
    let personIds = namedDoctors?.rows.map((person) => person.id) ?? [];
    if (eligibleIds.size) {
      personIds = personIds.length
        ? personIds.filter((id) => eligibleIds.has(id))
        : [...eligibleIds];
    }
    const personFilter = personIds.length ? personIds : null;
    const department = resolveDepartmentName(input.department) ?? null;

    const availabilityProjection =
      input.mode === 'earliest'
        ? `SELECT start_time, end_time, slot_minute, doctor_id,
                  doctor_name, department, doctor_rank
             FROM valid_slots
            ORDER BY start_time, doctor_name
            LIMIT 3`
        : input.mode === 'exact_time'
          ? `SELECT start_time, end_time, slot_minute, doctor_id,
                    doctor_name, department, doctor_rank
                FROM (
                  (SELECT start_time, end_time, slot_minute, doctor_id,
                          doctor_name, department, doctor_rank,
                          0 AS exactness
                     FROM valid_slots
                    WHERE slot_minute = $11::int
                    ORDER BY start_time, doctor_name
                    LIMIT 3)
                  UNION ALL
                  (SELECT start_time, end_time, slot_minute, doctor_id,
                          doctor_name, department, doctor_rank,
                          1 AS exactness
                     FROM valid_slots
                    WHERE slot_minute <> $11::int
                    ORDER BY abs(slot_minute - $11::int), start_time, doctor_name
                    LIMIT 3)
                ) AS ranked_slots
               ORDER BY exactness, start_time, doctor_name
               LIMIT 3`
          : `, marked_slots AS (
               SELECT valid_slots.*,
                      CASE
                        WHEN lag(end_time) OVER (
                          PARTITION BY doctor_id
                          ORDER BY start_time
                        ) >= start_time THEN 0
                        ELSE 1
                      END AS starts_window
                 FROM valid_slots
             ),
             windowed_slots AS (
               SELECT marked_slots.*,
                      sum(starts_window) OVER (
                        PARTITION BY doctor_id
                        ORDER BY start_time
                      ) AS window_id
                 FROM marked_slots
             ),
             availability_windows AS (
               SELECT doctor_id,
                      doctor_name,
                      department,
                      doctor_rank,
                      window_id,
                      min(start_time) AS start_time,
                      max(end_time) AS end_time,
                      count(*)::int AS slot_count
                 FROM windowed_slots
                GROUP BY doctor_id, doctor_name, department, doctor_rank, window_id
             )
             SELECT doctor_id,
                    doctor_name,
                    department,
                    doctor_rank,
                    sum(slot_count)::int AS slot_count,
                    jsonb_agg(
                      jsonb_build_object('start', start_time, 'end', end_time)
                      ORDER BY start_time
                    ) AS windows
               FROM availability_windows
              GROUP BY doctor_id, doctor_name, department, doctor_rank
              ORDER BY min(start_time), doctor_name
              LIMIT 3`;

    const result = await pool.query<AvailabilityRow | AvailabilitySummaryRow>(
      `WITH profile AS (
         SELECT timezone, slot_interval_minutes, $11::int AS requested_minute
         FROM business.profile
         WHERE id = 1
       ),
       generated_slots AS (
         SELECT generate_series(
           ($1::date + time '00:00') AT TIME ZONE profile.timezone,
           (($2::date + time '23:59:59') AT TIME ZONE profile.timezone),
           profile.slot_interval_minutes * interval '1 minute'
         ) AS slot_time,
         profile.timezone
         FROM profile
       ),
       valid_slots AS (
       SELECT
         slot.slot_time AS start_time,
         slot.slot_time + ($3 * interval '1 minute') AS end_time,
         (
           EXTRACT(hour FROM slot.slot_time AT TIME ZONE slot.timezone) * 60
           + EXTRACT(minute FROM slot.slot_time AT TIME ZONE slot.timezone)
         )::int AS slot_minute,
         person.id AS doctor_id,
         person.display_name AS doctor_name,
         COALESCE(person.professional_data->>'department', person.person_type) AS department,
         person.professional_data->>'rank' AS doctor_rank
       FROM generated_slots AS slot
       JOIN business.people AS person ON person.is_bookable
       JOIN scheduling.person_services AS qualification
         ON qualification.person_id = person.id
        AND qualification.service_id = $4
       -- A slot must be far enough out to survive the propose-then-confirm
       -- round trip (a separate patient message) before it is offered at all.
       WHERE slot.slot_time > now() + interval '15 minutes'
         AND slot.slot_time <= now() + ($5 * interval '1 day')
         AND ($6::uuid[] IS NULL OR person.id = ANY($6::uuid[]))
         AND (
           $7::text IS NULL
           OR lower(person.professional_data->>'department') = lower($7)
         )
         AND (
           $8::text IS NULL
           OR ($8 = 'morning'
             AND EXTRACT(hour FROM slot.slot_time AT TIME ZONE slot.timezone) < 12)
           OR ($8 = 'afternoon'
             AND EXTRACT(hour FROM slot.slot_time AT TIME ZONE slot.timezone) BETWEEN 12 AND 16)
           OR ($8 = 'evening'
             AND EXTRACT(hour FROM slot.slot_time AT TIME ZONE slot.timezone) >= 17)
         )
         AND NOT EXISTS (
           SELECT 1
           FROM scheduling.closures AS closure
           WHERE closure.closed_on =
             (slot.slot_time AT TIME ZONE slot.timezone)::date
         )
         AND EXISTS (
           SELECT 1
           FROM scheduling.opening_hours AS hours
           WHERE hours.day_of_week =
             EXTRACT(dow FROM slot.slot_time AT TIME ZONE slot.timezone)::smallint
             AND (slot.slot_time AT TIME ZONE slot.timezone)::time >= hours.start_local
             AND (
               (slot.slot_time + ($3 * interval '1 minute'))
               AT TIME ZONE slot.timezone
             )::time <= hours.end_local
         )
         AND EXISTS (
           SELECT 1
           FROM scheduling.person_working_hours AS hours
           WHERE hours.person_id = person.id
             AND hours.day_of_week =
               EXTRACT(dow FROM slot.slot_time AT TIME ZONE slot.timezone)::smallint
             AND (
               (slot.slot_time - ($9 * interval '1 minute'))
               AT TIME ZONE slot.timezone
             )::time >= hours.start_local
             AND (
               (
                 slot.slot_time
                 + (($3 + $10) * interval '1 minute')
               ) AT TIME ZONE slot.timezone
             )::time <= hours.end_local
         )
         AND NOT EXISTS (
           SELECT 1
           FROM scheduling.bookings AS booking
           WHERE booking.person_id = person.id
             AND booking.status = 'confirmed'
             AND tstzrange(booking.reserved_from, booking.reserved_until, '[)') &&
               tstzrange(
                 slot.slot_time - ($9 * interval '1 minute'),
                 slot.slot_time + (($3 + $10) * interval '1 minute'),
                 '[)'
               )
         )
       )
       ${availabilityProjection}`,
      [
        targetDate,
        searchEnd,
        service.durationMinutes,
        serviceId,
        settings.booking_horizon_days,
        personFilter,
        department,
        input.timeOfDay ?? null,
        service.bufferBeforeMinutes,
        service.bufferAfterMinutes,
        exactMinutes,
      ]
    );

    const base = {
      ok: true,
      mode: input.mode,
      timezone: settings.timezone,
      operationsSource: 'database',
      durationMinutes: service.durationMinutes,
      appointmentType: 'procedure',
      serviceId,
      scope: { date: resolvedDate ?? null, timeOfDay: input.timeOfDay ?? null },
    };
    if (!result.rows.length) {
      return { ...base, ok: false, status: 'no_available_slots', choices: [] };
    }

    if (input.mode === 'earliest') {
      const rows = result.rows as AvailabilityRow[];
      return {
        ...base,
        status: 'available',
        choices: rows.map((row) => publicSlot(row, service, serviceId, settings.timezone)),
      };
    }
    if (input.mode === 'exact_time') {
      const rows = result.rows as AvailabilityRow[];
      const exact = rows.filter((row) => Number(row.slot_minute) === exactMinutes);
      const choices = (exact.length ? exact : rows)
        .slice(0, 3)
        .map((row) => publicSlot(row, service, serviceId, settings.timezone));
      return {
        ...base,
        ok: exact.length > 0,
        status: exact.length ? 'available' : 'requested_time_unavailable',
        choices,
      };
    }

    const choices = (result.rows as AvailabilitySummaryRow[]).map((person) => ({
      doctorName: person.doctor_name,
      doctorRank: person.doctor_rank,
      department: person.department,
      date: targetDate,
      slotCount: Number(person.slot_count),
      windows: person.windows.map((window) => ({
        start: new Date(window.start).toISOString(),
        end: new Date(window.end).toISOString(),
      })),
    }));
    return { ...base, status: 'available', choices };
  } catch (error) {
    console.error('Error checking availability:', error);
    return { ok: false, status: 'system_error', choices: [] };
  }
};
