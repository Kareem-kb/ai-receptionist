import cron from 'node-cron';
import { pool } from '@/platform/database/pool.js';
import { sendWhatsAppAppointmentReminder } from '@/features/messaging/channels/whatsapp.js';
import { CLINIC_TIME_ZONE } from '@/platform/time/clinic-time.js';
import { getOrCreateChannelIdentity } from '@/features/identity/identity.service.js';
import { recordOutboundMessage } from '@/platform/observability/telemetry.js';

interface ReminderRow {
  id: string;
  patient_phone: string;
  start_time: Date;
  doctor_name: string;
}

type ReminderLanguage = 'en' | 'ar';

const getReminderLanguage = async (channelIdentityId: string): Promise<ReminderLanguage> => {
  const result = await pool.query<{ detected_language: string | null }>(
    `SELECT detected_language
     FROM private.conversations
     WHERE channel_identity_id = $1
       AND detected_language IN ('en', 'ar')
     ORDER BY last_activity_at DESC
     LIMIT 1`,
    [channelIdentityId],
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
           AND appointments.start_time > now()
           AND appointments.start_time <= now() + interval '12 hours'
         ORDER BY appointments.start_time
         FOR UPDATE SKIP LOCKED
         LIMIT 100
       ), claimed AS (
         UPDATE public.appointments appointments
         SET reminder_sent = true
         FROM due
         WHERE appointments.id = due.id
         RETURNING appointments.id, appointments.patient_phone, appointments.start_time, appointments.doctor_id
       )
       SELECT claimed.id, claimed.patient_phone, claimed.start_time, doctors.name AS doctor_name
       FROM claimed JOIN public.doctors doctors ON doctors.id = claimed.doctor_id`,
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

export const runReminderCycle = async () => {
  const reminders = await claimDueReminders();
  for (const row of reminders) {
    try {
      const identity = await getOrCreateChannelIdentity({
        channel: 'whatsapp',
        channelAccountId: 'default',
        externalUserId: row.patient_phone.replace(/^\+/, ''),
        verifiedByChannel: true,
      });
      const language = await getReminderLanguage(identity.id);
      const time = new Date(row.start_time).toLocaleString(language === 'ar' ? 'ar-SA' : 'en-US', {
        timeZone: CLINIC_TIME_ZONE,
        weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
        hour: '2-digit', minute: '2-digit',
      });
      const delivery = await sendWhatsAppAppointmentReminder(
        row.patient_phone,
        row.doctor_name,
        time,
        language,
      );
      await recordOutboundMessage({
        channelIdentityId: identity.id,
        channel: 'whatsapp',
        providerMessageId: delivery.providerMessageId,
        purpose: 'reminder',
        status: 'sent',
        appointmentId: row.id,
      });
    } catch (error) {
      await pool.query(`UPDATE public.appointments SET reminder_sent = false WHERE id = $1`, [row.id]);
      console.error('[Reminders] Delivery failed:', error instanceof Error ? error.message : 'unknown error');
    }
  }
};

export const startReminderService = () => {
  cron.schedule('0 * * * *', () => {
    void runReminderCycle().catch((error) => {
      console.error('[Reminders] Cycle failed:', error instanceof Error ? error.message : 'unknown error');
    });
  });
};
