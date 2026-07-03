import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { pool } from '../db/pool.js';

// Checks for available appointment slots.
export const checkAvailability = tool(
  async ({ doctorName, department, date }) => {
    try {
      let searchStartStr = new Date().toISOString();
      let searchEndStr = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      let limit = "LIMIT 10";

      if (date) {
        // If they ask for a specific date (YYYY-MM-DD), search the entire day in Riyadh time
        searchStartStr = `${date}T00:00:00.000+03:00`;
        searchEndStr = `${date}T23:59:59.000+03:00`;
        limit = ""; // No limit, show all slots for that day
      }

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
              AND EXTRACT(DOW FROM slot_time AT TIME ZONE 'Asia/Riyadh') != 5
              AND (
                  (EXTRACT(DOW FROM slot_time AT TIME ZONE 'Asia/Riyadh') = 6 AND 
                   EXTRACT(HOUR FROM slot_time AT TIME ZONE 'Asia/Riyadh') >= 10 AND 
                   EXTRACT(HOUR FROM slot_time AT TIME ZONE 'Asia/Riyadh') <= 17 AND
                   NOT (EXTRACT(HOUR FROM slot_time AT TIME ZONE 'Asia/Riyadh') = 17 AND EXTRACT(MINUTE FROM slot_time AT TIME ZONE 'Asia/Riyadh') > 0)
                  )
                  OR
                  (EXTRACT(DOW FROM slot_time AT TIME ZONE 'Asia/Riyadh') IN (0,1,2,3,4) AND 
                   EXTRACT(HOUR FROM slot_time AT TIME ZONE 'Asia/Riyadh') >= 8 AND 
                   EXTRACT(HOUR FROM slot_time AT TIME ZONE 'Asia/Riyadh') <= 21 AND
                   NOT (EXTRACT(HOUR FROM slot_time AT TIME ZONE 'Asia/Riyadh') = 21 AND EXTRACT(MINUTE FROM slot_time AT TIME ZONE 'Asia/Riyadh') > 0)
                  )
              )
        )
        SELECT 
            v.slot_time as start_time, 
            v.slot_time + INTERVAL '30 minutes' as end_time,
            d.id as doctor_id,
            d.name as doctor_name, 
            d.department 
        FROM valid_slots v
        CROSS JOIN doctors d
        LEFT JOIN appointments a ON a.doctor_id = d.id AND a.start_time = v.slot_time AND a.status = 'confirmed'
        WHERE a.id IS NULL
      `;
      const values: (string | number | boolean | Date | null)[] = [searchStartStr, searchEndStr];
      let paramCount = 3;

      if (doctorName) {
        query += ` AND d.name ILIKE $${paramCount}`;
        values.push(`%${doctorName}%`);
        paramCount++;
      }
      if (department) {
        let mappedDepartment = department;
        const lowerDept = department.toLowerCase();

        if (lowerDept.includes('family') || lowerDept.includes('general practice') || lowerDept.includes('gp')) {
          mappedDepartment = 'Family Medicine & General Practice';
        } else if (lowerDept.includes('pediatric')) {
          mappedDepartment = 'Pediatrics';
        } else if (lowerDept.includes('ob/gyn') || lowerDept.includes('obstetrics') || lowerDept.includes('gynecology')) {
          mappedDepartment = 'Obstetrics & Gynecology (OB/GYN)';
        } else if (lowerDept.includes('derm') || lowerDept.includes('aesthetic') || lowerDept.includes('skin')) {
          mappedDepartment = 'Dermatology & Aesthetics';
        } else if (lowerDept.includes('ortho') || lowerDept.includes('physio') || lowerDept.includes('bone') || lowerDept.includes('joint')) {
          mappedDepartment = 'Orthopedics & Physiotherapy';
        } else if (lowerDept.includes('dent') || lowerDept.includes('teeth') || lowerDept.includes('tooth')) {
          mappedDepartment = 'Dental Clinic';
        }

        query += ` AND d.department ILIKE $${paramCount}`;
        values.push(`%${mappedDepartment}%`);
        paramCount++;
      }

      query += ` ORDER BY v.slot_time ASC ${limit}`;

      const result = await pool.query(query, values);

      if (result.rows.length === 0) {
        return 'No available slots found matching the criteria in the specified time frame. Try searching a different date.';
      }

      return result.rows
        .map(
          (row) =>
            `Start Time: ${new Date(row.start_time).toLocaleString('en-US', { timeZone: 'Asia/Riyadh' })} | End Time: ${new Date(row.end_time).toLocaleString('en-US', { timeZone: 'Asia/Riyadh' })} | Doctor: ${row.doctor_name} (${row.department})`
        )
        .join('\n');
    } catch (error) {
      console.error('Error checking availability:', error);
      return 'Failed to check availability due to a system error.';
    }
  },
  {
    name: 'check_availability',
    description: 'Check for available unbooked appointment slots. Use this before trying to book. It dynamically computes valid times based on clinic hours (no Fridays, 8am-10pm weekdays, 10am-6pm Saturday).',
    schema: z.object({
      doctorName: z.string().optional().describe('Optional name of the doctor to filter by.'),
      department: z
        .string()
        .optional()
        .describe(
          "Optional department name to filter by. Valid options: 'Family Medicine & General Practice', 'Pediatrics', 'Obstetrics & Gynecology (OB/GYN)', 'Dermatology & Aesthetics', 'Orthopedics & Physiotherapy', 'Dental Clinic'"
        ),
      date: z.string().optional().describe('Optional specific date (YYYY-MM-DD) to search for slots. If provided, returns ALL available slots for that day. If omitted, returns the next few available slots from right now.'),
    }),
  }
);

// Books an appointment for a patient.
export const bookAppointment = tool(
  async ({ doctorName, startTime, patientPhone, patientName, visitReason }) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // 1. Look up Doctor ID using the Name provided by the AI
      const docRes = await client.query('SELECT id FROM doctors WHERE name ILIKE $1', [`%${doctorName}%`]);
      if (docRes.rowCount === 0) {
        throw new Error(`Could not find a doctor matching the name: ${doctorName}. Please check availability again.`);
      }
      const doctorId = docRes.rows[0].id;

      // 2. Create the appointment
      const insertBooking = `
        INSERT INTO appointments (doctor_id, start_time, patient_phone, patient_name, visit_reason, status) 
        VALUES ($1, $2, $3, $4, $5, 'confirmed')
        RETURNING id
      `;
      const bookingResult = await client.query(insertBooking, [
        doctorId,
        startTime,
        patientPhone,
        patientName,
        visitReason,
      ]);

      await client.query('COMMIT');
      
      const baseUrl = process.env.BASE_URL || 'http://localhost:3000';
      const calendarLink = `${baseUrl}/api/calendar/${bookingResult.rows[0].id}`;
      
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
    description: 'Book an appointment by reserving a specific doctor and time. STRICT RULE: DO NOT call this tool unless the patient has explicitly confirmed they want to book a specific time, date, AND a specific doctor. If there are multiple doctors available for a slot, you MUST ask the patient to choose a specific doctor first.',
    schema: z.object({
      doctorName: z.string().describe('The full name of the doctor (e.g., "Dr. Khalid Al-Faisal").'),
      startTime: z.string().describe('The exact ISO string of the slot start time.'),
      patientPhone: z.string().describe("The patient's phone number (WhatsApp number)."),
      patientName: z.string().describe("The patient's full name."),
      visitReason: z.string().describe('A brief reason for the visit.'),
    }),
  }
);

// Cancels an existing appointment.
export const cancelAppointment = tool(
  async ({ bookingId, patientPhone }) => {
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
      patientPhone: z.string().describe("The patient's phone number, for verification."),
    }),
  }
);

// Reschedules an appointment by cancelling the old one and booking a new one.
export const rescheduleAppointment = tool(
  async ({ oldBookingId, newDoctorName, newStartTime, patientPhone, patientName, visitReason }) => {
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

      // 2. Look up new doctor ID
      const docRes = await client.query('SELECT id FROM doctors WHERE name ILIKE $1', [`%${newDoctorName}%`]);
      if (docRes.rowCount === 0) {
        throw new Error(`Could not find a doctor matching the name: ${newDoctorName}.`);
      }
      const newDoctorId = docRes.rows[0].id;

      // 3. Book new appointment
      const insertBooking = `
        INSERT INTO appointments (doctor_id, start_time, patient_phone, patient_name, visit_reason, status) 
        VALUES ($1, $2, $3, $4, $5, 'confirmed')
        RETURNING id
      `;
      const newBookingResult = await client.query(insertBooking, [
        newDoctorId,
        newStartTime,
        patientPhone,
        patientName,
        visitReason,
      ]);

      await client.query('COMMIT');
      
      const baseUrl = process.env.BASE_URL || 'http://localhost:3000';
      const calendarLink = `${baseUrl}/api/calendar/${newBookingResult.rows[0].id}`;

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
      newDoctorName: z.string().describe('The full name of the doctor for the new slot (e.g., "Dr. Khalid Al-Faisal").'),
      newStartTime: z.string().describe('The exact ISO string of the new slot start time.'),
      patientPhone: z.string().describe("The patient's phone number for verification."),
      patientName: z.string().describe("The patient's full name."),
      visitReason: z.string().describe('A brief reason for the visit.'),
    }),
  }
);

// Fetches existing bookings for a patient.
export const getPatientBookings = tool(
  async ({ patientPhone }) => {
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
            `Booking ID: ${row.id} | Doctor: ${row.doctor_name} | Time: ${new Date(row.start_time).toLocaleString('en-US', { timeZone: 'Asia/Riyadh' })} | Reason: ${row.visit_reason}`
        )
        .join('\\n');
    } catch (error) {
      console.error('Error fetching patient bookings:', error);
      return 'Failed to fetch bookings due to a system error.';
    }
  },
  {
    name: 'get_patient_bookings',
    description: 'Fetch the active confirmed bookings for a patient. Use this tool BEFORE trying to cancel or reschedule an appointment to retrieve the correct booking ID.',
    schema: z.object({
      patientPhone: z.string().describe("The patient's phone number (WhatsApp number)."),
    }),
  }
);
