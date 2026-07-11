import { Router, Request, Response } from 'express';
import { pool } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';

export const dashboardRouter = Router();

// Secure all dashboard routes with Supabase Auth
dashboardRouter.use(requireAuth);

// GET /api/dashboard/kpis
dashboardRouter.get('/kpis', async (_req: Request, res: Response) => {
  try {
    const todayApptsQuery = await pool.query(
      `SELECT COUNT(*)
       FROM appointments
       WHERE (start_time AT TIME ZONE 'Asia/Riyadh')::date =
             (NOW() AT TIME ZONE 'Asia/Riyadh')::date`
    );

    const conversionQuery = await pool.query(
      `SELECT 
         COUNT(*) FILTER (WHERE status = 'confirmed') as confirmed,
         COUNT(*) as total
       FROM appointments`
    );

    const uniquePatientsQuery = await pool.query(
      `SELECT COUNT(DISTINCT patient_phone) FROM appointments`
    );

    const total = parseInt(conversionQuery.rows[0].total) || 1;
    const confirmed = parseInt(conversionQuery.rows[0].confirmed) || 0;
    
    res.json({
      appointmentsToday: parseInt(todayApptsQuery.rows[0].count),
      conversionRate: Math.round((confirmed / total) * 100),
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
             COUNT(*) FILTER (WHERE status = 'confirmed')::int AS confirmed_appointments,
             COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled_appointments,
             COUNT(*) FILTER (WHERE status = 'rescheduled')::int AS rescheduled_appointments,
             COUNT(*) FILTER (WHERE reminder_sent)::int AS reminders_sent,
             COUNT(DISTINCT patient_phone)::int AS unique_patients,
             COUNT(*) FILTER (
               WHERE (start_time AT TIME ZONE 'Asia/Riyadh')::date =
                     (NOW() AT TIME ZONE 'Asia/Riyadh')::date
             )::int AS appointments_today
           FROM appointments
         ),
         webhook_summary AS (
           SELECT
             COUNT(*)::int AS total_webhooks,
             COUNT(*) FILTER (WHERE status = 'processed')::int AS processed_webhooks,
             COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_webhooks,
             COUNT(*) FILTER (WHERE status = 'failed')::int AS failed_webhooks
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
    const totalAppointments = summary.total_appointments || 0;
    const totalWebhooks = summary.total_webhooks || 0;
    const conversationThreads = summary.conversation_threads || 0;

    res.json({
      ...summary,
      appointment_confirmation_rate: totalAppointments
        ? Math.round((summary.confirmed_appointments / totalAppointments) * 100)
        : 0,
      webhook_success_rate: totalWebhooks
        ? Math.round((summary.processed_webhooks / totalWebhooks) * 100)
        : 0,
      chat_booking_rate: conversationThreads
        ? Math.round((summary.booked_conversations / conversationThreads) * 100)
        : 0,
      reminder_coverage: summary.confirmed_appointments
        ? Math.round((summary.reminders_sent / summary.confirmed_appointments) * 100)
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
      `SELECT a.id, a.patient_name, a.patient_phone, a.start_time, a.status, a.visit_reason, d.name as doctor_name
       FROM appointments a
       JOIN doctors d ON a.doctor_id = d.id
       ORDER BY a.created_at DESC
       LIMIT 10`
    );
    res.json(query.rows);
  } catch (error) {
    console.error('Error fetching recent appointments:', error);
    res.status(500).json({ error: 'Failed to fetch recent appointments' });
  }
});

// GET /api/dashboard/doctor-stats
dashboardRouter.get('/doctor-stats', async (_req: Request, res: Response) => {
  try {
    const query = await pool.query(
      `SELECT d.name, d.department, COUNT(a.id) as appointment_count
       FROM doctors d
       LEFT JOIN appointments a ON d.id = a.doctor_id AND a.status = 'confirmed'
       GROUP BY d.id, d.name, d.department
       ORDER BY appointment_count DESC`
    );
    res.json(query.rows);
  } catch (error) {
    console.error('Error fetching doctor stats:', error);
    res.status(500).json({ error: 'Failed to fetch doctor stats' });
  }
});
