import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { pool } from '../db/pool.js';

// Checks for available appointment slots.
export const checkAvailability = tool(
  async ({ doctorName, department, startDate }) => {
    try {
      let query = `
        SELECT s.id as slot_id, s.start_time, s.end_time, d.name as doctor_name, d.department 
        FROM slots s 
        JOIN doctors d ON s.doctor_id = d.id 
        WHERE s.is_booked = false 
        AND s.start_time >= NOW()
      `;
      const values: (string | number | boolean | Date | null)[] = [];
      let paramCount = 1;

      if (doctorName) {
        query += ` AND d.name ILIKE $${paramCount}`;
        values.push(`%${doctorName}%`);
        paramCount++;
      }
      if (department) {
        let mappedDepartment = department;
        const lowerDept = department.toLowerCase();

        if (
          lowerDept.includes('family') ||
          lowerDept.includes('general practice') ||
          lowerDept.includes('gp')
        ) {
          mappedDepartment = 'Family Medicine & General Practice';
        } else if (lowerDept.includes('pediatric')) {
          mappedDepartment = 'Pediatrics';
        } else if (
          lowerDept.includes('ob/gyn') ||
          lowerDept.includes('obstetrics') ||
          lowerDept.includes('gynecology')
        ) {
          mappedDepartment = 'Obstetrics & Gynecology (OB/GYN)';
        } else if (
          lowerDept.includes('derm') ||
          lowerDept.includes('aesthetic') ||
          lowerDept.includes('skin')
        ) {
          mappedDepartment = 'Dermatology & Aesthetics';
        } else if (
          lowerDept.includes('ortho') ||
          lowerDept.includes('physio') ||
          lowerDept.includes('bone') ||
          lowerDept.includes('joint')
        ) {
          mappedDepartment = 'Orthopedics & Physiotherapy';
        } else if (
          lowerDept.includes('dent') ||
          lowerDept.includes('teeth') ||
          lowerDept.includes('tooth')
        ) {
          mappedDepartment = 'Dental Clinic';
        }

        query += ` AND d.department ILIKE $${paramCount}`;
        values.push(`%${mappedDepartment}%`);
        paramCount++;
      }
      if (startDate) {
        query += ` AND s.start_time >= $${paramCount}`;
        values.push(startDate);
        paramCount++;
      }

      query += ` ORDER BY s.start_time ASC LIMIT 5`;

      const result = await pool.query(query, values);

      if (result.rows.length === 0) {
        return 'No available slots found matching the criteria.';
      }

      return result.rows
        .map(
          (row) =>
            `Slot ID: ${row.slot_id} | Time: ${new Date(row.start_time).toLocaleString()} - ${new Date(row.end_time).toLocaleString()} | Doctor: ${row.doctor_name} (${row.department})`
        )
        .join('\n');
    } catch (error) {
      console.error('Error checking availability:', error);
      return 'Failed to check availability due to a system error.';
    }
  },
  {
    name: 'check_availability',
    description: 'Check for available unbooked appointment slots. Use this before trying to book.',
    schema: z.object({
      doctorName: z.string().optional().describe('Optional name of the doctor to filter by.'),
      department: z
        .string()
        .optional()
        .describe(
          "Optional department name to filter by. Valid options: 'Family Medicine', 'Pediatrics', 'Obstetrics & Gynecology (OB/GYN)', 'Dermatology & Aesthetics', 'Orthopedics & Physiotherapy', 'Dental Clinic'"
        ),
      startDate: z.string().optional().describe('Optional start date (ISO string) to filter from.'),
    }),
  }
);

// Books an appointment for a patient.
export const bookAppointment = tool(
  async ({ slotId, patientPhone, patientName, visitReason }) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // 🚀 OPTIMIZATION: Use UPDATE ... RETURNING to safely lock, check, and update in a single DB round-trip
      const updateSlot = await client.query(
        `
        UPDATE slots 
        SET is_booked = true 
        WHERE id = $1 AND is_booked = false 
        RETURNING id
      `,
        [slotId]
      );

      if (updateSlot.rowCount === 0) {
        throw new Error('Slot ID not found or is already booked. Please check availability again.');
      }

      // Create booking record
      const insertBooking = `
        INSERT INTO bookings (slot_id, patient_phone, patient_name, visit_reason, status) 
        VALUES ($1, $2, $3, $4, 'confirmed')
        RETURNING id
      `;
      const bookingResult = await client.query(insertBooking, [
        slotId,
        patientPhone,
        patientName,
        visitReason,
      ]);

      await client.query('COMMIT');
      return `Appointment successfully booked! Booking ID: ${bookingResult.rows[0].id}. Slot ID: ${slotId}.`;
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
    description: 'Book an appointment by reserving a specific slot ID. STRICT RULE: DO NOT call this tool unless the patient has explicitly confirmed they want to book a specific time and date.',
    schema: z.object({
      slotId: z.string().describe('The UUID of the slot to book.'),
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

      // 🚀 OPTIMIZATION: Update booking status and fetch slot_id in a single round-trip
      const updateBooking = await client.query(
        `
        UPDATE bookings 
        SET status = 'cancelled' 
        WHERE id = $1 AND patient_phone = $2 AND status != 'cancelled'
        RETURNING slot_id
      `,
        [bookingId, patientPhone]
      );

      if (updateBooking.rowCount === 0) {
        throw new Error('Booking not found, mismatching phone number, or already cancelled.');
      }

      const slotId = updateBooking.rows[0].slot_id;

      // Free up the slot
      await client.query('UPDATE slots SET is_booked = false WHERE id = $1', [slotId]);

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
  async ({ oldBookingId, newSlotId, patientPhone, patientName, visitReason }) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // 1. Cancel existing (Optimized single round-trip)
      const cancelBooking = await client.query(
        `
        UPDATE bookings 
        SET status = 'cancelled' 
        WHERE id = $1 AND patient_phone = $2 AND status != 'cancelled'
        RETURNING slot_id
      `,
        [oldBookingId, patientPhone]
      );

      if (cancelBooking.rowCount === 0) {
        throw new Error('Old booking not found, phone number mismatch, or already cancelled.');
      }
      const oldSlotId = cancelBooking.rows[0].slot_id;

      // Free up the old slot
      await client.query('UPDATE slots SET is_booked = false WHERE id = $1', [oldSlotId]);

      // 2. Book new (Optimized single round-trip)
      const updateNewSlot = await client.query(
        `
        UPDATE slots 
        SET is_booked = true 
        WHERE id = $1 AND is_booked = false 
        RETURNING id
      `,
        [newSlotId]
      );

      if (updateNewSlot.rowCount === 0) {
        throw new Error('New Slot ID not found or already booked. Please pick another one.');
      }

      const insertBooking = `
        INSERT INTO bookings (slot_id, patient_phone, patient_name, visit_reason, status) 
        VALUES ($1, $2, $3, $4, 'confirmed')
        RETURNING id
      `;
      const newBookingResult = await client.query(insertBooking, [
        newSlotId,
        patientPhone,
        patientName,
        visitReason,
      ]);

      await client.query('COMMIT');
      return `Successfully rescheduled! Old appointment cancelled. New Booking ID: ${newBookingResult.rows[0].id}. New Slot ID: ${newSlotId}.`;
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
      newSlotId: z.string().describe('The UUID of the new available slot to book.'),
      patientPhone: z.string().describe("The patient's phone number for verification."),
      patientName: z.string().describe("The patient's full name."),
      visitReason: z.string().describe('A brief reason for the visit.'),
    }),
  }
);
