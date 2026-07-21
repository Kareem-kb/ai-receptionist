import { and, count, desc, eq, sql } from 'drizzle-orm';
import { Router, type Request, type Response } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { isDoctorScheduledAt } from '@/features/appointments/clinic-directory.js';
import { db, pool } from '@/platform/database/pool.js';
import { appointments, doctors } from '@/platform/database/schema.js';
import { getOrCreateChannelIdentity } from '@/features/identity/identity.service.js';
import { CLINIC_UTC_OFFSET } from '@/platform/time/clinic-time.js';

export const appointmentDashboardRouter = Router();

const appointmentSchema = z.object({
  doctorId: z.string().uuid(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().regex(/^(?:[01]\d|2[0-3]):(?:00|30)$/),
  patientName: z.string().trim().min(2).max(100),
  patientPhone: z.string().trim().min(8).max(24),
  visitReason: z.string().trim().min(2).max(500),
});

type AppointmentInput = z.infer<typeof appointmentSchema> & {
  startTime: string;
  normalizedPhone: string;
};
type DatabaseError = { code?: string; message?: string };

const parseAppointment = (body: unknown): { data?: AppointmentInput; error?: string } => {
  const parsed = appointmentSchema.safeParse(body);
  if (!parsed.success)
    return { error: parsed.error.issues[0]?.message ?? 'Invalid appointment details' };
  const normalizedPhone = parsed.data.patientPhone.replace(/[\s()-]/g, '');
  if (!/^\+?[1-9]\d{7,14}$/.test(normalizedPhone))
    return { error: 'Enter a valid patient phone number' };
  const startTime = `${parsed.data.date}T${parsed.data.time}:00${CLINIC_UTC_OFFSET}`;
  const date = new Date(startTime);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== parsed.data.date) {
    return { error: 'Enter a valid appointment date and time' };
  }
  return { data: { ...parsed.data, normalizedPhone, startTime } };
};

const staffId = (req: Request) =>
  String((req as Request & { user?: { id?: string } }).user?.id ?? '');

const setActor = (client: PoolClient, userId: string, relatedId = '') =>
  client.query(
    `SELECT set_config('app.actor_type', 'staff', true),
          set_config('app.actor_user_id', $1, true),
          set_config('app.related_appointment_id', $2, true)`,
    [userId, relatedId]
  );

const validateDoctor = async (client: PoolClient, doctorId: string, startTime: string) => {
  const result = await client.query('SELECT id, name FROM doctors WHERE id = $1', [doctorId]);
  if (!result.rowCount) return { status: 404, error: 'Doctor not found' };
  if (!isDoctorScheduledAt(result.rows[0].name, startTime)) {
    return { status: 400, error: 'The selected doctor is not working at that time' };
  }
  return null;
};

const INSERT_APPOINTMENT_SQL = `WITH inserted AS (
  INSERT INTO appointments (doctor_id, start_time, patient_phone, patient_name, visit_reason, status, customer_id, source)
  VALUES ($1, $2, $3, $4, $5, 'scheduled', $6, 'staff')
  RETURNING id, doctor_id, patient_name, patient_phone, start_time, status, visit_reason
) SELECT inserted.*, doctors.name AS doctor_name
  FROM inserted JOIN doctors ON doctors.id = inserted.doctor_id`;

const customerForPhone = async (phone: string): Promise<string | null> => {
  try {
    const identity = await getOrCreateChannelIdentity({
      channel: 'whatsapp',
      channelAccountId: 'default',
      externalUserId: phone.replace(/^\+/, ''),
      verifiedByChannel: true,
    });
    return identity.customerId ?? null;
  } catch {
    return null; // Identity secrets can be configured later in a staged rollout.
  }
};

const appointmentError = (res: Response, error: unknown, action: string) => {
  const databaseError = error as DatabaseError;
  if (databaseError.code === '23505' || databaseError.code === '23P01')
    return res.status(409).json({
      code: 'appointment_time_conflict',
      error: 'This doctor already has an appointment during that time',
    });
  if (databaseError.code === 'P0001')
    return res
      .status(400)
      .json({ error: databaseError.message ?? 'Appointment violates scheduling rules' });
  console.error(`Error ${action} appointment:`, error);
  return res.status(500).json({ error: `Failed to ${action} appointment` });
};

const loadKpis = async () => {
  const [metrics] = await db
    .select({
      appointmentsToday: sql<number>`COUNT(*) FILTER (
        WHERE (${appointments.startTime} AT TIME ZONE 'Asia/Riyadh')::date =
              (NOW() AT TIME ZONE 'Asia/Riyadh')::date AND ${appointments.status} = 'scheduled')::int`,
      scheduled: sql<number>`COUNT(*) FILTER (WHERE ${appointments.status} = 'scheduled')::int`,
      total: sql<number>`COUNT(*) FILTER (WHERE ${appointments.status} IN ('scheduled', 'cancelled'))::int`,
      uniquePatients: sql<number>`COUNT(DISTINCT ${appointments.patientPhone})::int`,
    })
    .from(appointments);
  return {
    appointmentsToday: metrics.appointmentsToday,
    conversionRate: Math.round((metrics.scheduled / (metrics.total || 1)) * 100),
    uniquePatients: metrics.uniquePatients,
  };
};

const loadAppointments = (limit: number) =>
  db
    .select({
      id: appointments.id,
      doctor_id: appointments.doctorId,
      patient_name: appointments.patientName,
      patient_phone: appointments.patientPhone,
      start_time: appointments.startTime,
      status: appointments.status,
      visit_reason: appointments.visitReason,
      doctor_name: doctors.name,
    })
    .from(appointments)
    .innerJoin(doctors, eq(appointments.doctorId, doctors.id))
    .orderBy(desc(appointments.createdAt))
    .limit(limit);

const loadDoctors = () =>
  db
    .select({
      id: doctors.id,
      name: doctors.name,
      department: doctors.department,
      rank: doctors.rank,
    })
    .from(doctors)
    .orderBy(doctors.department, doctors.name);

const loadDoctorStats = () =>
  db
    .select({
      name: doctors.name,
      department: doctors.department,
      appointment_count: count(appointments.id),
    })
    .from(doctors)
    .leftJoin(
      appointments,
      and(eq(doctors.id, appointments.doctorId), eq(appointments.status, 'scheduled'))
    )
    .groupBy(doctors.id, doctors.name, doctors.department)
    .orderBy(desc(count(appointments.id)));

const setDashboardCacheHeaders = (res: Response) => {
  res.set('Cache-Control', 'private, max-age=15, stale-while-revalidate=15');
  res.set('Vary', 'Authorization');
};

appointmentDashboardRouter.get('/overview', async (_req, res) => {
  try {
    const [kpis, recentAppointments, doctorStats] = await Promise.all([
      loadKpis(),
      loadAppointments(20),
      loadDoctorStats(),
    ]);
    setDashboardCacheHeaders(res);
    res.json({ kpis, recentAppointments, doctorStats });
  } catch (error) {
    console.error('Error fetching dashboard overview:', error);
    res.status(500).json({ error: 'Failed to fetch dashboard overview' });
  }
});

appointmentDashboardRouter.get('/calendar', async (_req, res) => {
  try {
    const [calendarAppointments, calendarDoctors] = await Promise.all([
      loadAppointments(200),
      loadDoctors(),
    ]);
    setDashboardCacheHeaders(res);
    res.json({ appointments: calendarAppointments, doctors: calendarDoctors });
  } catch (error) {
    console.error('Error fetching dashboard calendar:', error);
    res.status(500).json({ error: 'Failed to fetch dashboard calendar' });
  }
});

appointmentDashboardRouter.post('/appointments', async (req, res) => {
  const parsed = parseAppointment(req.body);
  if (!parsed.data) return void res.status(400).json({ error: parsed.error });
  const { doctorId, patientName, visitReason, normalizedPhone, startTime } = parsed.data;
  const customerId = await customerForPhone(normalizedPhone);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await setActor(client, staffId(req));
    const doctorError = await validateDoctor(client, doctorId, startTime);
    if (doctorError) {
      await client.query('ROLLBACK');
      return void res.status(doctorError.status).json({ error: doctorError.error });
    }
    const created = await client.query(INSERT_APPOINTMENT_SQL, [
      doctorId,
      startTime,
      normalizedPhone,
      patientName,
      visitReason,
      customerId,
    ]);
    await client.query('COMMIT');
    res.status(201).json(created.rows[0]);
  } catch (error) {
    await client.query('ROLLBACK');
    appointmentError(res, error, 'create');
  } finally {
    client.release();
  }
});

appointmentDashboardRouter.patch('/appointments/:id', async (req, res) => {
  const parsed = parseAppointment(req.body);
  if (!parsed.data) return void res.status(400).json({ error: parsed.error });
  const { doctorId, patientName, visitReason, normalizedPhone, startTime } = parsed.data;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const doctorError = await validateDoctor(client, doctorId, startTime);
    if (doctorError) {
      await client.query('ROLLBACK');
      return void res.status(doctorError.status).json({ error: doctorError.error });
    }
    const existing = await client.query<{ id: string; customer_id: string | null }>(
      `SELECT id, customer_id FROM appointments WHERE id = $1 AND status = 'scheduled' FOR UPDATE`,
      [req.params.id]
    );
    if (!existing.rowCount) {
      await client.query('ROLLBACK');
      const current = await pool.query('SELECT status FROM appointments WHERE id = $1', [
        req.params.id,
      ]);
      return void res.status(current.rowCount ? 409 : 404).json({
        error: current.rowCount
          ? `Cannot reschedule an appointment with status ${current.rows[0].status}`
          : 'Appointment not found',
      });
    }
    const customerId = existing.rows[0].customer_id ?? (await customerForPhone(normalizedPhone));
    await setActor(client, staffId(req), String(req.params.id));
    const created = await client.query(INSERT_APPOINTMENT_SQL, [
      doctorId,
      startTime,
      normalizedPhone,
      patientName,
      visitReason,
      customerId,
    ]);
    await setActor(client, staffId(req), created.rows[0].id);
    await client.query(
      `UPDATE appointments SET status = 'rescheduled', replaced_by_appointment_id = $2 WHERE id = $1`,
      [req.params.id, created.rows[0].id]
    );
    await client.query('COMMIT');
    res.json(created.rows[0]);
  } catch (error) {
    await client.query('ROLLBACK');
    appointmentError(res, error, 'reschedule');
  } finally {
    client.release();
  }
});

appointmentDashboardRouter.patch('/appointments/:id/status', async (req, res) => {
  const nextStatus = req.body?.status;
  if (!['cancelled', 'completed', 'no_show'].includes(nextStatus)) {
    return void res.status(400).json({ error: 'Status must be cancelled, completed, or no_show' });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await setActor(client, staffId(req));
    const updated = await client.query(
      `UPDATE appointments SET status = $2 WHERE id = $1 AND status = 'scheduled' RETURNING id, status`,
      [req.params.id, nextStatus]
    );
    if (updated.rowCount) {
      await client.query('COMMIT');
      return void res.json(updated.rows[0]);
    }
    const existing = await client.query('SELECT status FROM appointments WHERE id = $1', [
      req.params.id,
    ]);
    await client.query('ROLLBACK');
    if (!existing.rowCount) return void res.status(404).json({ error: 'Appointment not found' });
    res.status(409).json({
      error: `Cannot change an appointment from ${existing.rows[0].status} to ${nextStatus}`,
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error updating appointment status:', error);
    res.status(500).json({ error: 'Failed to update appointment status' });
  } finally {
    client.release();
  }
});
