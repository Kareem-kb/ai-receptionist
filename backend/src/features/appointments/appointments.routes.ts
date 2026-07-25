import { Router, type Request, type Response } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { getOrCreateChannelIdentity } from '@/features/identity/identity.service.js';
import {
  decryptExternalId,
  encryptExternalId,
  hashExternalId,
} from '@/features/identity/identity-crypto.js';
import { authenticatedPerson } from '@/platform/auth/auth.middleware.js';
import { pool } from '@/platform/database/pool.js';

export const appointmentDashboardRouter = Router();

const appointmentSchema = z.object({
  doctorId: z.string().uuid(),
  serviceId: z.string().uuid().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().regex(/^(?:[01]\d|2[0-3]):(?:00|30)$/),
  patientName: z.string().trim().min(2).max(100),
  patientPhone: z.string().trim().min(8).max(24),
  visitReason: z.string().trim().min(2).max(500),
});

type AppointmentInput = z.infer<typeof appointmentSchema> & {
  normalizedPhone: string;
};
type DatabaseError = { code?: string; message?: string };

const parseAppointment = (body: unknown): { data?: AppointmentInput; error?: string } => {
  const parsed = appointmentSchema.safeParse(body);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid appointment details' };
  }
  const normalizedPhone = parsed.data.patientPhone.replace(/[\s()+-]/g, '');
  if (!/^[1-9]\d{7,14}$/.test(normalizedPhone)) {
    return { error: 'Enter a valid patient phone number' };
  }
  if (Number.isNaN(new Date(`${parsed.data.date}T12:00:00Z`).getTime())) {
    return { error: 'Enter a valid appointment date' };
  }
  return { data: { ...parsed.data, normalizedPhone } };
};

const setActor = (client: PoolClient, req: Request) => {
  const actorPersonId = authenticatedPerson(req)?.id ?? '';
  return client.query(
    `SELECT set_config('app.actor_person_id', $1, true)`,
    [actorPersonId],
  );
};

const resolveStartTime = async (
  client: PoolClient,
  date: string,
  time: string,
): Promise<Date> => {
  const result = await client.query<{ starts_at: Date }>(
    `SELECT (($1::date + $2::time) AT TIME ZONE profile.timezone) AS starts_at
     FROM business.profile AS profile
     WHERE profile.id = 1`,
    [date, time],
  );
  if (!result.rowCount) throw new Error('Business profile is not configured.');
  return result.rows[0].starts_at;
};

const validatePersonSchedule = async (
  client: PoolClient,
  personId: string,
  startsAt: Date,
) => {
  const result = await client.query<{ id: string; display_name: string }>(
    `SELECT person.id, person.display_name
     FROM business.people AS person
     JOIN business.profile AS profile ON profile.id = 1
     WHERE person.id = $1
       AND person.is_bookable
       AND NOT EXISTS (
         SELECT 1
         FROM scheduling.closures AS closure
         WHERE closure.closed_on = ($2::timestamptz AT TIME ZONE profile.timezone)::date
       )
       AND EXISTS (
         SELECT 1
         FROM scheduling.person_working_hours AS hours
         WHERE hours.person_id = person.id
           AND hours.day_of_week =
             EXTRACT(dow FROM ($2::timestamptz AT TIME ZONE profile.timezone))::smallint
           AND ($2::timestamptz AT TIME ZONE profile.timezone)::time >= hours.start_local
           AND ($2::timestamptz AT TIME ZONE profile.timezone)::time < hours.end_local
       )
     LIMIT 1`,
    [personId, startsAt],
  );
  if (!result.rowCount) {
    return { status: 400, error: 'The selected person is not working at that time' };
  }
  return null;
};

const resolveServiceId = async (
  client: PoolClient,
  personId: string,
  requestedServiceId: string | undefined,
  visitReason: string,
): Promise<string> => {
  if (requestedServiceId) {
    const selected = await client.query<{ id: string }>(
      `SELECT service.id
       FROM catalog.services AS service
       JOIN scheduling.person_services AS qualification
         ON qualification.service_id = service.id
       WHERE service.id = $1
         AND qualification.person_id = $2
         AND service.publication_status = 'approved'`,
      [requestedServiceId, personId],
    );
    if (!selected.rowCount) {
      throw new Error('The selected service is not approved or is not offered by this person.');
    }
    return selected.rows[0].id;
  }

  const candidates = await client.query<{ id: string; exact_match: boolean }>(
    `SELECT
       service.id,
       (
         lower(btrim(service.title)) = lower(btrim($2))
         OR EXISTS (
           SELECT 1
           FROM unnest(service.keywords) AS keyword(value)
           WHERE lower(btrim(keyword.value)) = lower(btrim($2))
         )
       ) AS exact_match
     FROM catalog.services AS service
     JOIN scheduling.person_services AS qualification
       ON qualification.service_id = service.id
      AND qualification.person_id = $1
     WHERE service.publication_status = 'approved'
     ORDER BY exact_match DESC, service.title
     LIMIT 2`,
    [personId, visitReason],
  );
  const exact = candidates.rows.filter((row) => row.exact_match);
  if (exact.length === 1) return exact[0].id;
  if (candidates.rowCount === 1) return candidates.rows[0].id;
  throw new Error(
    'Select a catalog service for this booking; the person offers more than one service.',
  );
};

const customerForPhone = async (phone: string): Promise<string> => {
  const identity = await getOrCreateChannelIdentity({
    channel: 'whatsapp',
    channelAccountId: 'default',
    externalUserId: phone,
    verifiedByChannel: true,
  });
  return identity.customerId;
};

const appointmentError = (res: Response, error: unknown, action: string) => {
  const databaseError = error as DatabaseError;
  if (databaseError.code === '23505' || databaseError.code === '23P01') {
    return res.status(409).json({
      code: 'appointment_time_conflict',
      error: 'This person already has a booking during that time',
    });
  }
  if (databaseError.code === 'P0001' || error instanceof Error) {
    return res.status(400).json({
      error: databaseError.message ?? `Booking cannot be ${action}d`,
    });
  }
  console.error(`Error ${action} booking:`, error);
  return res.status(500).json({ error: `Failed to ${action} booking` });
};

interface BookingRow {
  id: string;
  doctor_id: string;
  patient_name: string | null;
  phone_ciphertext: string | null;
  start_time: Date;
  status: 'scheduled' | 'cancelled' | 'rescheduled' | 'completed' | 'no_show';
  visit_reason: string | null;
  doctor_name: string;
}

const serializeBooking = (row: BookingRow) => ({
  id: row.id,
  doctor_id: row.doctor_id,
  patient_name: row.patient_name ?? '',
  patient_phone: row.phone_ciphertext ? decryptExternalId(row.phone_ciphertext) : '',
  start_time: row.start_time,
  status: row.status,
  visit_reason: row.visit_reason ?? '',
  doctor_name: row.doctor_name,
});

const bookingSelect = `
  SELECT
    booking.id,
    booking.person_id AS doctor_id,
    booking.customer_name_snapshot AS patient_name,
    booking.phone_ciphertext,
    booking.starts_at AS start_time,
    CASE
      WHEN booking.status = 'confirmed' THEN 'scheduled'
      WHEN booking.status = 'cancelled' AND booking.replaced_by_booking_id IS NOT NULL
        THEN 'rescheduled'
      ELSE booking.status
    END AS status,
    booking.customer_note AS visit_reason,
    person.display_name AS doctor_name
  FROM scheduling.bookings AS booking
  JOIN business.people AS person ON person.id = booking.person_id`;

const loadKpis = async () => {
  const result = await pool.query<{
    appointments_today: number;
    confirmed: number;
    total: number;
    unique_patients: number;
  }>(
    `SELECT
       count(*) FILTER (
         WHERE (booking.starts_at AT TIME ZONE profile.timezone)::date =
               (now() AT TIME ZONE profile.timezone)::date
           AND booking.status = 'confirmed'
       )::int AS appointments_today,
       count(*) FILTER (WHERE booking.status = 'confirmed')::int AS confirmed,
       count(*)::int AS total,
       count(DISTINCT booking.customer_id)::int AS unique_patients
     FROM scheduling.bookings AS booking
     JOIN business.profile AS profile ON profile.id = 1`,
  );
  const metrics = result.rows[0];
  return {
    appointmentsToday: metrics.appointments_today,
    conversionRate: Math.round((metrics.confirmed / (metrics.total || 1)) * 100),
    uniquePatients: metrics.unique_patients,
  };
};

const loadAppointments = async (limit: number) => {
  const result = await pool.query<BookingRow>(
    `${bookingSelect}
     ORDER BY booking.created_at DESC
     LIMIT $1`,
    [limit],
  );
  return result.rows.map(serializeBooking);
};

const loadDoctors = async () => {
  const result = await pool.query<{
    id: string;
    name: string;
    department: string | null;
    rank: string | null;
  }>(
    `SELECT
       id,
       display_name AS name,
       professional_data->>'department' AS department,
       professional_data->>'rank' AS rank
     FROM business.people
     WHERE is_bookable
     ORDER BY professional_data->>'department', display_name`,
  );
  return result.rows;
};

const loadDoctorStats = async () => {
  const result = await pool.query(
    `SELECT
       person.display_name AS name,
       person.professional_data->>'department' AS department,
       count(booking.id)::int AS appointment_count
     FROM business.people AS person
     LEFT JOIN scheduling.bookings AS booking
       ON booking.person_id = person.id
      AND booking.status = 'confirmed'
     WHERE person.is_bookable
     GROUP BY person.id, person.display_name, person.professional_data
     ORDER BY count(booking.id) DESC, person.display_name`,
  );
  return result.rows;
};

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
  const input = parsed.data;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await setActor(client, req);
    const startsAt = await resolveStartTime(client, input.date, input.time);
    const scheduleError = await validatePersonSchedule(client, input.doctorId, startsAt);
    if (scheduleError) {
      await client.query('ROLLBACK');
      return void res.status(scheduleError.status).json({ error: scheduleError.error });
    }
    const serviceId = await resolveServiceId(
      client,
      input.doctorId,
      input.serviceId,
      input.visitReason,
    );
    const customerId = await customerForPhone(input.normalizedPhone);
    const created = await client.query<{ id: string }>(
      `SELECT scheduling.create_confirmed_booking(
         $1, $2, ARRAY[$3::uuid], $4, $5, $6, $7
       ) AS id`,
      [
        input.doctorId,
        startsAt,
        serviceId,
        customerId,
        input.patientName,
        hashExternalId('whatsapp', input.normalizedPhone),
        encryptExternalId(input.normalizedPhone),
      ],
    );
    await client.query(
      `UPDATE scheduling.bookings SET customer_note = $2 WHERE id = $1`,
      [created.rows[0].id, input.visitReason],
    );
    const result = await client.query<BookingRow>(
      `${bookingSelect} WHERE booking.id = $1`,
      [created.rows[0].id],
    );
    await client.query('COMMIT');
    res.status(201).json(serializeBooking(result.rows[0]));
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
  const input = parsed.data;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await setActor(client, req);
    const existing = await client.query<{ customer_id: string | null; service_id: string }>(
      `SELECT booking.customer_id, line.service_id
       FROM scheduling.bookings AS booking
       JOIN scheduling.booking_services AS line
         ON line.booking_id = booking.id AND line.ordinal = 1
       WHERE booking.id = $1 AND booking.status = 'confirmed'
       FOR UPDATE OF booking`,
      [req.params.id],
    );
    if (!existing.rowCount) {
      await client.query('ROLLBACK');
      return void res.status(409).json({ error: 'Confirmed booking not found' });
    }
    const startsAt = await resolveStartTime(client, input.date, input.time);
    const scheduleError = await validatePersonSchedule(client, input.doctorId, startsAt);
    if (scheduleError) {
      await client.query('ROLLBACK');
      return void res.status(scheduleError.status).json({ error: scheduleError.error });
    }
    const serviceId = input.serviceId
      ? await resolveServiceId(client, input.doctorId, input.serviceId, input.visitReason)
      : existing.rows[0].service_id;
    const customerId = existing.rows[0].customer_id ?? await customerForPhone(input.normalizedPhone);
    const created = await client.query<{ id: string }>(
      `SELECT scheduling.create_confirmed_booking(
         $1, $2, ARRAY[$3::uuid], $4, $5, $6, $7
       ) AS id`,
      [
        input.doctorId,
        startsAt,
        serviceId,
        customerId,
        input.patientName,
        hashExternalId('whatsapp', input.normalizedPhone),
        encryptExternalId(input.normalizedPhone),
      ],
    );
    await client.query(
      `UPDATE scheduling.bookings
       SET customer_note = $2
       WHERE id = $1`,
      [created.rows[0].id, input.visitReason],
    );
    await client.query(
      `UPDATE scheduling.bookings
       SET status = 'cancelled', replaced_by_booking_id = $2
       WHERE id = $1`,
      [req.params.id, created.rows[0].id],
    );
    const result = await client.query<BookingRow>(
      `${bookingSelect} WHERE booking.id = $1`,
      [created.rows[0].id],
    );
    await client.query('COMMIT');
    res.json(serializeBooking(result.rows[0]));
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
    await setActor(client, req);
    const updated = await client.query<BookingRow>(
      `WITH changed AS (
         UPDATE scheduling.bookings
         SET status = $2
         WHERE id = $1 AND status = 'confirmed'
         RETURNING id
       )
       ${bookingSelect}
       JOIN changed ON changed.id = booking.id`,
      [req.params.id, nextStatus],
    );
    if (!updated.rowCount) {
      await client.query('ROLLBACK');
      return void res.status(409).json({ error: 'Confirmed booking not found' });
    }
    await client.query('COMMIT');
    res.json(serializeBooking(updated.rows[0]));
  } catch (error) {
    await client.query('ROLLBACK');
    appointmentError(res, error, 'update');
  } finally {
    client.release();
  }
});
