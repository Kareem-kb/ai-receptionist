import cron from 'node-cron';
import { pool } from '@/platform/database/pool.js';
import { sendWhatsAppAppointmentReminder } from '@/features/messaging/channels/whatsapp.js';
import { getOrCreateChannelIdentity } from '@/features/identity/identity.service.js';
import { recordOutboundMessage } from '@/platform/observability/telemetry.js';
import { formatReminderAppointmentTime, type ReminderLanguage } from './reminder-formatting.js';

interface ReminderRow {
  id: string;
  patient_phone: string;
  start_time: Date;
  attempt_start_time: Date;
  doctor_name: string;
  doctor_name_ar: string | null;
}

const getReminderLanguage = async (channelIdentityId: string): Promise<ReminderLanguage> => {
  const result = await pool.query<{ detected_language: string | null }>(
    `SELECT detected_language
     FROM private.conversations
     WHERE channel_identity_id = $1
       AND detected_language IN ('en', 'ar')
     ORDER BY last_activity_at DESC
     LIMIT 1`,
    [channelIdentityId]
  );
  return result.rows[0]?.detected_language === 'ar' ? 'ar' : 'en';
};

const claimDueReminders = async (): Promise<ReminderRow[]> => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query<ReminderRow>(
      `WITH due AS (
         SELECT appointments.id
         FROM public.appointments appointments
         WHERE appointments.status = 'scheduled'
           AND appointments.reminder_sent = false
           AND (
             appointments.reminder_attempted_at IS NULL
             OR appointments.reminder_attempt_start_time IS DISTINCT FROM appointments.start_time
           )
           AND appointments.start_time > now()
           AND appointments.start_time <= now() + interval '12 hours'
         ORDER BY appointments.start_time
         FOR UPDATE SKIP LOCKED
         LIMIT 100
       ), claimed AS (
         UPDATE public.appointments appointments
         SET reminder_attempted_at = now(),
             reminder_attempt_start_time = appointments.start_time
         FROM due
         WHERE appointments.id = due.id
         RETURNING appointments.id, appointments.patient_phone, appointments.start_time,
                   appointments.reminder_attempt_start_time AS attempt_start_time,
                   appointments.doctor_id
       )
       SELECT claimed.id, claimed.patient_phone, claimed.start_time, claimed.attempt_start_time,
              doctors.name AS doctor_name, doctor_profiles.name_ar AS doctor_name_ar
       FROM claimed
       JOIN public.doctors doctors ON doctors.id = claimed.doctor_id
       LEFT JOIN private.doctor_profiles doctor_profiles
         ON doctor_profiles.doctor_id = claimed.doctor_id
        AND doctor_profiles.status = 'active'`
    );
    await client.query('COMMIT');
    return result.rows;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const reminderIsStillCurrent = async (row: ReminderRow): Promise<boolean> => {
  const result = await pool.query<{ id: string }>(
    `SELECT id
     FROM public.appointments
     WHERE id = $1
       AND status = 'scheduled'
       AND reminder_sent = false
       AND start_time = $2
       AND reminder_attempt_start_time = $2
       AND reminder_attempted_at IS NOT NULL
       AND start_time > now()`,
    [row.id, row.attempt_start_time]
  );
  return result.rows.length === 1;
};

const completeReminder = async (row: ReminderRow): Promise<void> => {
  await pool.query(
    `UPDATE public.appointments
     SET reminder_sent = true
     WHERE id = $1
       AND status = 'scheduled'
       AND reminder_sent = false
       AND start_time = $2
       AND reminder_attempt_start_time = $2`,
    [row.id, row.attempt_start_time]
  );
};

export const runReminderCycle = async () => {
  const reminders = await claimDueReminders();
  for (const row of reminders) {
    let providerAccepted = false;
    try {
      const identity = await getOrCreateChannelIdentity({
        channel: 'whatsapp',
        channelAccountId: 'default',
        externalUserId: row.patient_phone.replace(/^\+/, ''),
        verifiedByChannel: true,
      });
      const language = await getReminderLanguage(identity.id);
      const time = formatReminderAppointmentTime(new Date(row.start_time), language);

      // The attempt was durably consumed before leaving the database. Recheck the
      // exact schedule revision immediately before calling Meta so a cancellation
      // or reschedule after the claim cannot emit the stale reminder.
      if (!(await reminderIsStillCurrent(row))) continue;

      const delivery = await sendWhatsAppAppointmentReminder(
        row.patient_phone,
        language === 'ar' ? (row.doctor_name_ar ?? row.doctor_name) : row.doctor_name,
        time,
        language
      );
      providerAccepted = true;
      await completeReminder(row);
      try {
        await recordOutboundMessage({
          channelIdentityId: identity.id,
          channel: 'whatsapp',
          providerMessageId: delivery.providerMessageId,
          purpose: 'reminder',
          status: 'sent',
          appointmentId: row.id,
        });
      } catch (error) {
        // Meta already accepted the reminder. Do not make the appointment
        // eligible for another send just because noncritical telemetry failed.
        console.error(
          '[Reminders] Delivery telemetry failed:',
          error instanceof Error ? error.message : 'unknown error'
        );
      }
    } catch (error) {
      console.error(
        providerAccepted
          ? '[Reminders] Post-delivery persistence failed; attempt will not be resent automatically:'
          : '[Reminders] Delivery attempt failed; automatic retry is disabled to prevent duplicates:',
        error instanceof Error ? error.message : 'unknown error'
      );
    }
  }
};

export const startReminderService = () => {
  cron.schedule('0 * * * *', () => {
    void runReminderCycle().catch((error) => {
      console.error(
        '[Reminders] Cycle failed:',
        error instanceof Error ? error.message : 'unknown error'
      );
    });
  });
};
