import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { isDoctorScheduledAt } from '../domain/clinic-directory.js';

export const dashboardRouter = Router();

const createAppointmentSchema = z.object({
  doctorId: z.string().uuid(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().regex(/^(?:[01]\d|2[0-3]):(?:00|30)$/),
  patientName: z.string().trim().min(2).max(100),
  patientPhone: z.string().trim().min(8).max(24),
  visitReason: z.string().trim().min(2).max(500),
});

interface DatabaseError {
  code?: string;
  message?: string;
}

// Secure all dashboard routes with Supabase Auth
dashboardRouter.use(requireAuth);

// GET /api/dashboard/kpis
dashboardRouter.get('/kpis', async (_req: Request, res: Response) => {
  try {
    const todayApptsQuery = await pool.query(
      `SELECT COUNT(*)
       FROM appointments
       WHERE (start_time AT TIME ZONE 'Asia/Riyadh')::date =
             (NOW() AT TIME ZONE 'Asia/Riyadh')::date
         AND status = 'scheduled'`
    );

    const conversionQuery = await pool.query(
      `SELECT 
         COUNT(*) FILTER (WHERE status = 'scheduled') as scheduled,
         COUNT(*) FILTER (WHERE status IN ('scheduled', 'cancelled')) as total
       FROM appointments`
    );

    const uniquePatientsQuery = await pool.query(
      `SELECT COUNT(DISTINCT patient_phone) FROM appointments`
    );

    const total = parseInt(conversionQuery.rows[0].total) || 1;
    const scheduled = parseInt(conversionQuery.rows[0].scheduled) || 0;
    
    res.json({
      appointmentsToday: parseInt(todayApptsQuery.rows[0].count),
      conversionRate: Math.round((scheduled / total) * 100),
      uniquePatients: parseInt(uniquePatientsQuery.rows[0].count),
    });
  } catch (error) {
    console.error('Error fetching KPIs:', error);
    res.status(500).json({ error: 'Failed to fetch KPIs' });
  }
});

// GET /api/dashboard/insights
dashboardRouter.get('/insights', async (_req: Request, res: Response) => {
  try {
    const [summaryResult, dailyActivityResult, departmentResult] = await Promise.all([
      pool.query(
        `WITH conversation_threads AS (
           SELECT DISTINCT thread_id FROM checkpoints
         ),
         appointment_summary AS (
           SELECT
             COUNT(*)::int AS total_appointments,
             COUNT(*) FILTER (WHERE status = 'scheduled')::int AS scheduled_appointments,
             COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled_appointments,
             COUNT(*) FILTER (WHERE status = 'rescheduled')::int AS rescheduled_appointments,
             COUNT(*) FILTER (WHERE reminder_sent)::int AS reminders_sent,
             COUNT(DISTINCT patient_phone)::int AS unique_patients,
             COUNT(*) FILTER (
               WHERE (start_time AT TIME ZONE 'Asia/Riyadh')::date =
                     (NOW() AT TIME ZONE 'Asia/Riyadh')::date
                 AND status = 'scheduled'
             )::int AS appointments_today
           FROM appointments
         ),
         webhook_summary AS (
           SELECT
             COUNT(*)::int AS total_webhooks
           FROM processed_webhooks
         ),
         booked_threads AS (
           SELECT COUNT(DISTINCT c.thread_id)::int AS booked_conversations
           FROM conversation_threads c
           JOIN appointments a ON a.patient_phone = c.thread_id
         )
         SELECT
           appointment_summary.*,
           webhook_summary.*,
           (SELECT COUNT(*)::int FROM conversation_threads) AS conversation_threads,
           booked_threads.booked_conversations
         FROM appointment_summary
         CROSS JOIN webhook_summary
         CROSS JOIN booked_threads`
      ),
      pool.query(
        `WITH days AS (
           SELECT generate_series(
             (NOW() AT TIME ZONE 'Asia/Riyadh')::date - 6,
             (NOW() AT TIME ZONE 'Asia/Riyadh')::date,
             INTERVAL '1 day'
           )::date AS day
         ),
         messages AS (
           SELECT (created_at AT TIME ZONE 'Asia/Riyadh')::date AS day, COUNT(*)::int AS count
           FROM processed_webhooks
           WHERE created_at >= NOW() - INTERVAL '7 days'
           GROUP BY 1
         ),
         bookings AS (
           SELECT (created_at AT TIME ZONE 'Asia/Riyadh')::date AS day, COUNT(*)::int AS count
           FROM appointments
           WHERE created_at >= NOW() - INTERVAL '7 days'
           GROUP BY 1
         )
         SELECT
           days.day::text,
           COALESCE(messages.count, 0)::int AS messages,
           COALESCE(bookings.count, 0)::int AS bookings
         FROM days
         LEFT JOIN messages USING (day)
         LEFT JOIN bookings USING (day)
         ORDER BY days.day`
      ),
      pool.query(
        `SELECT
           doctors.department,
           COUNT(appointments.id)::int AS appointments
         FROM doctors
         LEFT JOIN appointments ON appointments.doctor_id = doctors.id
         GROUP BY doctors.department
         ORDER BY appointments DESC, doctors.department ASC`
      ),
    ]);

    const summary = summaryResult.rows[0];
    const conversationThreads = summary.conversation_threads || 0;

    res.json({
      ...summary,
      chat_booking_rate: conversationThreads
        ? Math.round((summary.booked_conversations / conversationThreads) * 100)
        : 0,
      reminder_coverage: summary.scheduled_appointments
        ? Math.round((summary.reminders_sent / summary.scheduled_appointments) * 100)
        : 0,
      daily_activity: dailyActivityResult.rows,
      department_activity: departmentResult.rows,
    });
  } catch (error) {
    console.error('Error fetching dashboard insights:', error);
    res.status(500).json({ error: 'Failed to fetch dashboard insights' });
  }
});

// GET /api/dashboard/recent-appointments
dashboardRouter.get('/recent-appointments', async (_req: Request, res: Response) => {
  try {
    const query = await pool.query(
      `SELECT a.id, a.doctor_id, a.patient_name, a.patient_phone, a.start_time, a.status, a.visit_reason, d.name as doctor_name
       FROM appointments a
       JOIN doctors d ON a.doctor_id = d.id
       ORDER BY a.created_at DESC
       LIMIT 200`
    );
    res.json(query.rows);
  } catch (error) {
    console.error('Error fetching recent appointments:', error);
    res.status(500).json({ error: 'Failed to fetch recent appointments' });
  }
});

// GET /api/dashboard/doctors
dashboardRouter.get('/doctors', async (_req: Request, res: Response) => {
  try {
    const result = await pool.query(
      `SELECT id, name, department, rank
       FROM doctors
       ORDER BY department, name`,
    );
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching doctors:', error);
    res.status(500).json({ error: 'Failed to fetch doctors' });
  }
});

// POST /api/dashboard/appointments
dashboardRouter.post('/appointments', async (req: Request, res: Response) => {
  const parsed = createAppointmentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid appointment details' });
    return;
  }

  const { doctorId, date, time, patientName, patientPhone, visitReason } = parsed.data;
  const normalizedPhone = patientPhone.replace(/[\s()-]/g, '');
  if (!/^\+?[1-9]\d{7,14}$/.test(normalizedPhone)) {
    res.status(400).json({ error: 'Enter a valid patient phone number' });
    return;
  }

  const startTime = `${date}T${time}:00+03:00`;
  const parsedStartTime = new Date(startTime);
  if (Number.isNaN(parsedStartTime.getTime()) || parsedStartTime.toISOString().slice(0, 10) !== date) {
    res.status(400).json({ error: 'Enter a valid appointment date and time' });
    return;
  }

  try {
    const doctorResult = await pool.query(
      'SELECT id, name FROM doctors WHERE id = $1',
      [doctorId],
    );
    if (doctorResult.rowCount === 0) {
      res.status(404).json({ error: 'Doctor not found' });
      return;
    }

    if (!isDoctorScheduledAt(doctorResult.rows[0].name, startTime)) {
      res.status(400).json({ error: 'The selected doctor is not working at that time' });
      return;
    }

    const result = await pool.query(
      `WITH inserted AS (
         INSERT INTO appointments
           (doctor_id, start_time, patient_phone, patient_name, visit_reason, status)
         VALUES ($1, $2, $3, $4, $5, 'scheduled')
         RETURNING id, doctor_id, patient_name, patient_phone, start_time, status, visit_reason
       )
       SELECT inserted.*, doctors.name AS doctor_name
       FROM inserted
       JOIN doctors ON doctors.id = inserted.doctor_id`,
      [doctorId, startTime, normalizedPhone, patientName, visitReason],
    );
    res.status(201).json(result.rows[0]);
  } catch (error) {
    const databaseError = error as DatabaseError;
    if (databaseError.code === '23505') {
      res.status(409).json({ error: 'This doctor already has an appointment at that time' });
      return;
    }
    if (databaseError.code === 'P0001') {
      res.status(400).json({ error: databaseError.message ?? 'Appointment violates scheduling rules' });
      return;
    }
    console.error('Error creating appointment:', error);
    res.status(500).json({ error: 'Failed to create appointment' });
  }
});

// PATCH /api/dashboard/appointments/:id
// Rescheduling updates the active booking in place. The uniqueness constraint on
// doctor_id/start_time remains the final protection against double booking.
dashboardRouter.patch('/appointments/:id', async (req: Request, res: Response) => {
  const parsed = createAppointmentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid appointment details' });
    return;
  }

  const { doctorId, date, time, patientName, patientPhone, visitReason } = parsed.data;
  const normalizedPhone = patientPhone.replace(/[\s()-]/g, '');
  if (!/^\+?[1-9]\d{7,14}$/.test(normalizedPhone)) {
    res.status(400).json({ error: 'Enter a valid patient phone number' });
    return;
  }

  const startTime = `${date}T${time}:00+03:00`;
  const parsedStartTime = new Date(startTime);
  if (Number.isNaN(parsedStartTime.getTime()) || parsedStartTime.toISOString().slice(0, 10) !== date) {
    res.status(400).json({ error: 'Enter a valid appointment date and time' });
    return;
  }

  try {
    const doctorResult = await pool.query('SELECT id, name FROM doctors WHERE id = $1', [doctorId]);
    if (doctorResult.rowCount === 0) {
      res.status(404).json({ error: 'Doctor not found' });
      return;
    }
    if (!isDoctorScheduledAt(doctorResult.rows[0].name, startTime)) {
      res.status(400).json({ error: 'The selected doctor is not working at that time' });
      return;
    }

    const result = await pool.query(
      `WITH updated AS (
         UPDATE appointments
         SET doctor_id = $2,
             start_time = $3,
             patient_phone = $4,
             patient_name = $5,
             visit_reason = $6,
             reminder_sent = FALSE
         WHERE id = $1
           AND status = 'scheduled'
         RETURNING id, doctor_id, patient_name, patient_phone, start_time, status, visit_reason
       )
       SELECT updated.*, doctors.name AS doctor_name
       FROM updated
       JOIN doctors ON doctors.id = updated.doctor_id`,
      [req.params.id, doctorId, startTime, normalizedPhone, patientName, visitReason],
    );

    if (result.rowCount) {
      res.json(result.rows[0]);
      return;
    }

    const existing = await pool.query('SELECT status FROM appointments WHERE id = $1', [req.params.id]);
    if (existing.rowCount === 0) {
      res.status(404).json({ error: 'Appointment not found' });
      return;
    }
    res.status(409).json({ error: `Cannot reschedule an appointment with status ${existing.rows[0].status}` });
  } catch (error) {
    const databaseError = error as DatabaseError;
    if (databaseError.code === '23505') {
      res.status(409).json({ error: 'This doctor already has an appointment at that time' });
      return;
    }
    if (databaseError.code === 'P0001') {
      res.status(400).json({ error: databaseError.message ?? 'Appointment violates scheduling rules' });
      return;
    }
    console.error('Error rescheduling appointment:', error);
    res.status(500).json({ error: 'Failed to reschedule appointment' });
  }
});

// PATCH /api/dashboard/appointments/:id/status
// Staff can cancel an active appointment. Historical terminal records cannot
// be reopened through the dashboard.
dashboardRouter.patch('/appointments/:id/status', async (req: Request, res: Response) => {
  const nextStatus = req.body?.status;
  if (nextStatus !== 'cancelled') {
    res.status(400).json({ error: 'Status must be cancelled' });
    return;
  }

  try {
    const update = await pool.query(
      `UPDATE appointments
       SET status = $2
       WHERE id = $1
         AND status = 'scheduled'
         AND $2::text = 'cancelled'
       RETURNING id, status`,
      [req.params.id, nextStatus],
    );

    if (update.rowCount) {
      res.json(update.rows[0]);
      return;
    }

    const existing = await pool.query('SELECT status FROM appointments WHERE id = $1', [req.params.id]);
    if (existing.rowCount === 0) {
      res.status(404).json({ error: 'Appointment not found' });
      return;
    }

    res.status(409).json({
      error: `Cannot change an appointment from ${existing.rows[0].status} to ${nextStatus}`,
    });
  } catch (error) {
    console.error('Error updating appointment status:', error);
    res.status(500).json({ error: 'Failed to update appointment status' });
  }
});

// GET /api/dashboard/doctor-stats
dashboardRouter.get('/doctor-stats', async (_req: Request, res: Response) => {
  try {
    const query = await pool.query(
      `SELECT d.name, d.department, COUNT(a.id) as appointment_count
       FROM doctors d
       LEFT JOIN appointments a ON d.id = a.doctor_id AND a.status = 'scheduled'
       GROUP BY d.id, d.name, d.department
       ORDER BY appointment_count DESC`
    );
    res.json(query.rows);
  } catch (error) {
    console.error('Error fetching doctor stats:', error);
    res.status(500).json({ error: 'Failed to fetch doctor stats' });
  }
});
