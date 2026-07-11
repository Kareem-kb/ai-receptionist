import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import crypto from 'crypto';
import { pool } from '../db/pool.js';
import {
  CLINIC_TIME_ZONE,
  CLINIC_UTC_OFFSET,
  formatClinicTime,
  getClinicYmd,
  parseClinicExactTimeToMinutes,
  resolveClinicDateInput,
  getClinicDateParts,
  addDaysToYmd,
} from '../utils/clinic-time.js';
import {
  buildDoctorScheduleFilterSql,
  formatDoctorChoices,
  isDoctorScheduledAt,
  resolveDepartment,
  resolveDoctor,
  DOCTOR_DEFINITIONS,
} from '../domain/clinic-directory.js';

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

// Checks for available appointment slots.
export const checkAvailability = tool(
  async ({ doctorName, department, date, timeOfDay, exactTime }) => {
    try {
      const exactTimeMinutes = exactTime ? parseClinicExactTimeToMinutes(exactTime, timeOfDay) : null;
      if (exactTime && exactTimeMinutes === null) {
        return 'Invalid exactTime format. Use a time like "10:00 AM", "4:30 PM", "16:30", or Arabic numerals such as "٤:٣٠ م".';
      }

      let resolvedDate = resolveClinicDateInput(date);
      if (date && !resolvedDate) {
        return 'Invalid date format. Use YYYY-MM-DD, a weekday, or a relative date like tomorrow / بكرة.';
      }

      const nowParts = getClinicDateParts();
      const isPastEightThirty = nowParts.hour > 20 || (nowParts.hour === 20 && nowParts.minute >= 30);
      
      if (!date && isPastEightThirty) {
        resolvedDate = addDaysToYmd(getClinicYmd(), 1);
      }

      const doctorLookup = doctorName ? await findDoctorRowsForName(doctorName) : undefined;
      if (doctorLookup?.error) return doctorLookup.error;
      if (doctorName && doctorLookup && doctorLookup.rows.length === 0) {
        return `No doctor matched "${doctorName}". Ask the patient to choose a doctor from the clinic doctor list.`;
      }

      const mappedDepartment = resolveDepartmentName(department);

      let searchStartStr = new Date().toISOString();
      let searchEndStr = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      let limit = 'LIMIT 100';

      if (resolvedDate) {
        // Search the entire date in Jeddah clinic local time.
        searchStartStr = `${resolvedDate}T00:00:00.000${CLINIC_UTC_OFFSET}`;
        searchEndStr = `${resolvedDate}T23:59:59.000${CLINIC_UTC_OFFSET}`;
        limit = ''; // No limit, show all slots for that day
      }

      const doctorScheduleFilter = buildDoctorScheduleFilterSql('d.name', 'v.slot_time');
      let query = `
        WITH params AS (
            SELECT 
                $1::timestamptz as search_start,
                $2::timestamptz as search_end
        ),
        generated_slots AS (
            SELECT slot_time
            FROM params, generate_series(
                DATE_TRUNC('hour', params.search_start), 
                params.search_end, 
                INTERVAL '30 minutes'
            ) AS slot_time
        ),
        valid_slots AS (
            SELECT slot_time 
            FROM generated_slots
            WHERE slot_time > NOW()
              AND slot_time <= NOW() + INTERVAL '90 days'
              AND EXTRACT(DOW FROM slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') != 5
              AND EXTRACT(HOUR FROM slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') != 12
              AND (
                  (EXTRACT(DOW FROM slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') = 6 AND 
                   EXTRACT(HOUR FROM slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') >= 10 AND 
                   EXTRACT(HOUR FROM slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') <= 17 AND
                   NOT (EXTRACT(HOUR FROM slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') = 17 AND EXTRACT(MINUTE FROM slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') > 0)
                  )
                  OR
                  (EXTRACT(DOW FROM slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') IN (0,1,2,3,4) AND 
                   EXTRACT(HOUR FROM slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') >= 8 AND 
                   EXTRACT(HOUR FROM slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') <= 21 AND
                   NOT (EXTRACT(HOUR FROM slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') = 21 AND EXTRACT(MINUTE FROM slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') > 0)
                  )
              )
        )
        SELECT 
            v.slot_time as start_time, 
            v.slot_time + INTERVAL '30 minutes' as end_time,
            d.id as doctor_id,
            d.name as doctor_name, 
            d.department,
            d.rank as doctor_rank
        FROM valid_slots v
        CROSS JOIN doctors d
        LEFT JOIN appointments a ON a.doctor_id = d.id AND a.start_time = v.slot_time AND a.status = 'confirmed'
        WHERE a.id IS NULL
          AND (${doctorScheduleFilter})
      `;
      const values: (string | number | boolean | Date | null | string[])[] = [searchStartStr, searchEndStr];
      let paramCount = 3;

      if (doctorLookup && doctorLookup.rows.length > 0) {
        query += ` AND d.id = ANY($${paramCount}::uuid[])`;
        values.push(doctorLookup.rows.map((doctor) => doctor.id));
        paramCount++;
      }

      if (mappedDepartment) {
        query += ` AND d.department = $${paramCount}`;
        values.push(mappedDepartment);
        paramCount++;
      }

      if (timeOfDay) {
        if (timeOfDay === 'morning') {
          query += ` AND EXTRACT(HOUR FROM v.slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') < 12`;
        } else if (timeOfDay === 'afternoon') {
          query += ` AND EXTRACT(HOUR FROM v.slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') >= 12 AND EXTRACT(HOUR FROM v.slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') < 17`;
        } else if (timeOfDay === 'evening') {
          query += ` AND EXTRACT(HOUR FROM v.slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') >= 17`;
        }
      }

      const baseQuery = query;
      const baseValues = [...values];

      if (exactTimeMinutes !== null) {
        query += ` AND (EXTRACT(HOUR FROM v.slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') * 60 + EXTRACT(MINUTE FROM v.slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}')) = $${paramCount}`;
        values.push(exactTimeMinutes);
        paramCount++;
        limit = '';
      }

      query += ` ORDER BY v.slot_time ASC ${limit}`;

      const result = await pool.query(query, values);

      if (result.rows.length === 0) {
        if (doctorName && resolvedDate && doctorLookup && doctorLookup.rows.length === 1) {
            const dbDoctor = doctorLookup.rows[0];
            const resolvedDocDef = DOCTOR_DEFINITIONS.find(d => d.name === dbDoctor.name);
            if (resolvedDocDef) {
               const searchDateObj = new Date(`${resolvedDate}T12:00:00.000${CLINIC_UTC_OFFSET}`);
               const searchDow = getClinicDateParts(searchDateObj).dow;
               const worksThatDay = resolvedDocDef.schedule.some(w => w.dow === searchDow);
               
               if (!worksThatDay) {
                   return `Doctor ${dbDoctor.name} is not in the office on ${resolvedDate}.`;
               } else if (exactTimeMinutes === null) {
                   return `Doctor ${dbDoctor.name} is fully booked on ${resolvedDate}. No available slots found.`;
               }
            }
        }

        if (exactTimeMinutes !== null) {
          const nearbyValues = [...baseValues, exactTimeMinutes];
          const nearbyResult = await pool.query(
            `${baseQuery}
             ORDER BY ABS((EXTRACT(HOUR FROM v.slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}') * 60 + EXTRACT(MINUTE FROM v.slot_time AT TIME ZONE '${CLINIC_TIME_ZONE}')) - $${baseValues.length + 1}) ASC,
                      v.slot_time ASC
             LIMIT 5`,
            nearbyValues
          );

          if (nearbyResult.rows.length === 0) {
            if (doctorName && resolvedDate && doctorLookup && doctorLookup.rows.length === 1) {
                const dbDoctor = doctorLookup.rows[0];
                return `Doctor ${dbDoctor.name} is fully booked around ${exactTime} on ${resolvedDate}. No nearby available times found.`;
            }
            return 'Slot unavailable. No nearby available times found matching the criteria.';
          }

          const suggestions = nearbyResult.rows.map((row) => {
            const timeStr = formatClinicTime(row.start_time);
            const isoStr = new Date(row.start_time).toISOString();
            return `${timeStr} with ${row.doctor_name} (${row.doctor_rank} - ${row.department}) | Doctor ID: ${row.doctor_id} | ISO: ${isoStr}`;
          });

          return `Slot unavailable for ${exactTime}. Nearby available times:\n- ${suggestions.join('\n- ')}`;
        }

        return 'No available slots found matching the criteria in the specified time frame. Try searching a different date.';
      }

      if (exactTimeMinutes !== null) {
        return result.rows
          .map((row) => {
            const timeStr = formatClinicTime(row.start_time);
            const isoStr = new Date(row.start_time).toISOString();
            return `Exact Slot Available\nDoctor: ${row.doctor_name} (${row.doctor_rank} - ${row.department})\nDoctor ID: ${row.doctor_id}\nStart Time: ${timeStr} Jeddah time\nISO: ${isoStr}`;
          })
          .join('\n\n');
      }

      const grouped: Record<
        string,
        {
          id: string;
          name: string;
          department: string;
          rank: string;
          dateStr: string;
          count: number;
          firstTime: string;
          lastTime: string;
        }
      > = {};

      for (const row of result.rows) {
        const dateStr = getClinicYmd(new Date(row.start_time));
        const doctorKey = `${row.doctor_id}|${dateStr}`;
        
        if (!grouped[doctorKey]) {
          const timeStr = formatClinicTime(row.start_time);
          grouped[doctorKey] = {
            id: row.doctor_id,
            name: row.doctor_name,
            department: row.department,
            rank: row.doctor_rank,
            dateStr,
            count: 0,
            firstTime: timeStr,
            lastTime: timeStr,
          };
        }

        grouped[doctorKey].count++;
        grouped[doctorKey].lastTime = formatClinicTime(row.start_time);
      }

      let output = '';
      for (const summary of Object.values(grouped)) {
        output += `Doctor: ${summary.name} (${summary.rank} - ${summary.department})\nDoctor ID: ${summary.id}\nDate: ${summary.dateStr}\nStatus: Available\nTotal Open Slots: ${summary.count}\nAvailable Between: ${summary.firstTime} and ${summary.lastTime} Jeddah time\n\n`;
      }
      return output.trim();
    } catch (error) {
      console.error('Error checking availability:', error);
      return 'Failed to check availability due to a system error.';
    }
  },
  {
    name: 'check_availability',
    description:
      'Check for available unbooked appointment slots in Jeddah clinic local time. Use this before trying to book. It dynamically computes valid times based on clinic hours and each doctor schedule (no Fridays, 8am-10pm weekdays, 10am-6pm Saturday).',
    schema: z.object({
      doctorName: z.string().optional().describe('Optional name of the doctor to filter by.'),
      department: z
        .string()
        .optional()
        .describe(
          "Optional department name to filter by. Valid options: 'Family Medicine & General Practice', 'Pediatrics', 'Obstetrics & Gynecology (OB/GYN)', 'Dermatology & Aesthetics', 'Orthopedics & Physiotherapy', 'Dental Clinic'"
        ),
      date: z
        .string()
        .optional()
        .describe(
          'Optional date to search for slots in Jeddah time. Prefer YYYY-MM-DD; Arabic/English relative dates and weekday names are accepted.'
        ),
      timeOfDay: z
        .enum(['morning', 'afternoon', 'evening'])
        .optional()
        .describe(
          'Optional time of day to filter by. morning (8 AM-12 PM), afternoon (12 PM-5 PM), evening (5 PM-10 PM).'
        ),
      exactTime: z
        .string()
        .optional()
        .describe(
          'Optional exact time to check, such as "10:00 AM", "4:30 PM", "16:30", "٤:٣٠ م", or "الساعة ٤ ونص". When provided, returns only matching bookable slots with Doctor IDs, ISO strings, or nearby alternatives.'
        ),
    }),
  }
);

// Helper to create expiring signed calendar links
const createSignedCalendarParams = (id: string, lang?: string): string => {
  const expires = Date.now() + 3 * 24 * 60 * 60 * 1000; // 3 days
  const secret = process.env.CALENDAR_SIGNING_SECRET;
  if (!secret) {
    throw new Error('Server configuration error: CALENDAR_SIGNING_SECRET is missing.');
  }
  const data = `${id}:${expires}`;
  const sig = crypto.createHmac('sha256', secret).update(data).digest('hex');
  let params = `?expires=${expires}&sig=${sig}`;
  if (lang) params += `&lang=${lang}`;
  return params;
};

// Books an appointment for a patient.
export const bookAppointment = tool(
  async ({ doctorId, doctorName, startTime, patientName, visitReason, language }, config) => {
    const patientPhone = config?.configurable?.patientPhone;
    if (!patientPhone) throw new Error('Missing verified patient phone number from context.');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const doctor = await findSingleDoctorForBooking(doctorId, doctorName);
      if (!isDoctorScheduledAt(doctor.name, startTime)) {
        throw new Error(
          `${doctor.name} is not scheduled at ${formatClinicTime(startTime)} Jeddah time. Please check availability again.`
        );
      }

      const conflict = await client.query(
        `
        SELECT id FROM appointments
        WHERE doctor_id = $1 AND start_time = $2 AND status = 'confirmed'
        LIMIT 1
      `,
        [doctor.id, startTime]
      );

      if (conflict.rows.length > 0) {
        throw new Error('That appointment slot was just booked. Please check availability again.');
      }

      const insertBooking = `
        INSERT INTO appointments (doctor_id, start_time, patient_phone, patient_name, visit_reason, status) 
        VALUES ($1, $2, $3, $4, $5, 'confirmed')
        RETURNING id
      `;
      const bookingResult = await client.query(insertBooking, [
        doctor.id,
        startTime,
        patientPhone,
        patientName,
        visitReason,
      ]);

      await client.query('COMMIT');

      const baseUrl = process.env.BASE_URL || 'http://localhost:3000';
      const calendarLink = `${baseUrl}/api/calendar/${bookingResult.rows[0].id}${createSignedCalendarParams(bookingResult.rows[0].id, language)}`;

      return `Appointment successfully booked! Booking ID: ${bookingResult.rows[0].id}.\nCalendar Link: ${calendarLink}`;
    } catch (error) {
      await client.query('ROLLBACK');
      console.error('Error booking appointment:', error);
      const errorMessage = error instanceof Error ? error.message : String(error);
      return `Failed to book appointment: ${errorMessage}`;
    } finally {
      client.release();
    }
  },
  {
    name: 'book_appointment',
    description:
      'Book an appointment by reserving a specific doctor and time. STRICT RULE: DO NOT call this tool unless the patient has explicitly confirmed they want to book a specific time, date, AND a specific doctor. If there are multiple doctors available for a slot, you MUST ask the patient to choose a specific doctor first.',
    schema: z.object({
      doctorId: z
        .string()
        .uuid()
        .optional()
        .describe('Preferred doctor UUID returned by an exact check_availability result.'),
      doctorName: z
        .string()
        .optional()
        .describe('Fallback full name of the doctor if doctorId is not available.'),
      startTime: z.string().describe('The exact ISO string of the slot start time.'),
      patientName: z.string().describe("The patient's full name."),
      visitReason: z.string().describe('A brief reason for the visit.'),
      language: z
        .enum(['en', 'ar'])
        .optional()
        .describe('The language the user is speaking in, to localize the calendar invite.'),
    }),
  }
);

// Cancels an existing appointment.
export const cancelAppointment = tool(
  async ({ bookingId }, config) => {
    const patientPhone = config?.configurable?.patientPhone;
    if (!patientPhone) throw new Error('Missing verified patient phone number from context.');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const updateBooking = await client.query(
        `
        UPDATE appointments 
        SET status = 'cancelled' 
        WHERE id = $1 AND patient_phone = $2 AND status = 'confirmed'
        RETURNING id
      `,
        [bookingId, patientPhone]
      );

      if (updateBooking.rowCount === 0) {
        throw new Error('Booking not found, mismatching phone number, or already cancelled.');
      }

      await client.query('COMMIT');
      return `Appointment (Booking ID: ${bookingId}) has been successfully cancelled.`;
    } catch (error) {
      await client.query('ROLLBACK');
      console.error('Error cancelling appointment:', error);
      const errorMessage = error instanceof Error ? error.message : String(error);
      return `Failed to cancel appointment: ${errorMessage}`;
    } finally {
      client.release();
    }
  },
  {
    name: 'cancel_appointment',
    description: 'Cancel an existing appointment and free up the time slot.',
    schema: z.object({
      bookingId: z.string().describe('The UUID of the booking to cancel.'),
    }),
  }
);

// Reschedules an appointment by cancelling the old one and booking a new one.
export const rescheduleAppointment = tool(
  async ({
    oldBookingId,
    newDoctorId,
    newDoctorName,
    newStartTime,
    patientName,
    visitReason,
    language,
  }, config) => {
    const patientPhone = config?.configurable?.patientPhone;
    if (!patientPhone) throw new Error('Missing verified patient phone number from context.');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // 1. Mark existing as rescheduled
      const cancelBooking = await client.query(
        `
        UPDATE appointments 
        SET status = 'rescheduled' 
        WHERE id = $1 AND patient_phone = $2 AND status = 'confirmed'
        RETURNING id
      `,
        [oldBookingId, patientPhone]
      );

      if (cancelBooking.rowCount === 0) {
        throw new Error('Old booking not found, phone number mismatch, or already cancelled.');
      }

      const newDoctor = await findSingleDoctorForBooking(newDoctorId, newDoctorName);
      if (!isDoctorScheduledAt(newDoctor.name, newStartTime)) {
        throw new Error(
          `${newDoctor.name} is not scheduled at ${formatClinicTime(newStartTime)} Jeddah time. Please check availability again.`
        );
      }

      const conflict = await client.query(
        `
        SELECT id FROM appointments
        WHERE doctor_id = $1 AND start_time = $2 AND status = 'confirmed'
        LIMIT 1
      `,
        [newDoctor.id, newStartTime]
      );

      if (conflict.rows.length > 0) {
        throw new Error('That appointment slot was just booked. Please check availability again.');
      }

      const insertBooking = `
        INSERT INTO appointments (doctor_id, start_time, patient_phone, patient_name, visit_reason, status) 
        VALUES ($1, $2, $3, $4, $5, 'confirmed')
        RETURNING id
      `;
      const newBookingResult = await client.query(insertBooking, [
        newDoctor.id,
        newStartTime,
        patientPhone,
        patientName,
        visitReason,
      ]);

      await client.query('COMMIT');

      const baseUrl = process.env.BASE_URL || 'http://localhost:3000';
      const calendarLink = `${baseUrl}/api/calendar/${newBookingResult.rows[0].id}${createSignedCalendarParams(newBookingResult.rows[0].id, language)}`;

      return `Successfully rescheduled! Old appointment cancelled. New Booking ID: ${newBookingResult.rows[0].id}.\nCalendar Link: ${calendarLink}`;
    } catch (error) {
      await client.query('ROLLBACK');
      console.error('Error rescheduling appointment:', error);
      const errorMessage = error instanceof Error ? error.message : String(error);
      return `Failed to reschedule appointment: ${errorMessage}`;
    } finally {
      client.release();
    }
  },
  {
    name: 'reschedule_appointment',
    description:
      'Reschedule an appointment. Cancels the old booking and creates a new one at the new slot.',
    schema: z.object({
      oldBookingId: z.string().describe('The UUID of the existing booking to cancel.'),
      newDoctorId: z
        .string()
        .uuid()
        .optional()
        .describe('Preferred doctor UUID returned by an exact check_availability result for the new slot.'),
      newDoctorName: z
        .string()
        .optional()
        .describe('Fallback full name of the doctor for the new slot if newDoctorId is not available.'),
      newStartTime: z.string().describe('The exact ISO string of the new slot start time.'),
      patientName: z.string().describe("The patient's full name."),
      visitReason: z.string().describe('A brief reason for the visit.'),
      language: z
        .enum(['en', 'ar'])
        .optional()
        .describe('The language the user is speaking in, to localize the calendar invite.'),
    }),
  }
);

// Fetches existing bookings for a patient.
export const getPatientBookings = tool(
  async (_input, config) => {
    const patientPhone = config?.configurable?.patientPhone;
    if (!patientPhone) throw new Error('Missing verified patient phone number from context.');
    try {
      const query = `
        SELECT a.id, a.status, a.visit_reason, a.start_time, d.name as doctor_name
        FROM appointments a
        JOIN doctors d ON a.doctor_id = d.id
        WHERE a.patient_phone = $1 AND a.status = 'confirmed'
        ORDER BY a.start_time ASC
      `;
      const result = await pool.query(query, [patientPhone]);

      if (result.rows.length === 0) {
        return 'No active confirmed bookings found for this phone number.';
      }

      return result.rows
        .map(
          (row) =>
            `Booking ID: ${row.id} | Doctor: ${row.doctor_name} | Time: ${new Date(row.start_time).toLocaleString('en-US', { timeZone: CLINIC_TIME_ZONE })} Jeddah time | Reason: ${row.visit_reason}`
        )
        .join('\\n');
    } catch (error) {
      console.error('Error fetching patient bookings:', error);
      return 'Failed to fetch bookings due to a system error.';
    }
  },
  {
    name: 'get_patient_bookings',
    description:
      'Fetch the active confirmed bookings for a patient. Use this tool BEFORE trying to cancel or reschedule an appointment to retrieve the correct booking ID.',
    schema: z.object({}),
  }
);
