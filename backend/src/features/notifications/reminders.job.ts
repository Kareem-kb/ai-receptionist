import cron from 'node-cron';
import { pool } from '@/platform/database/pool.js';
import { sendWhatsAppAppointmentReminder } from '@/features/messaging/channels/whatsapp.js';
import { decryptExternalId } from '@/features/identity/identity-crypto.js';
import { DEFAULT_CLINIC_TIME_ZONE } from '@/platform/time/clinic-time.js';
import { getClinicIdentity } from '@/features/clinic/clinic.service.js';
import { recordOutboundMessage } from '@/platform/observability/telemetry.js';
import { formatReminderAppointmentTime, type ReminderLanguage } from './reminder-formatting.js';

interface ReminderRow {
  job_id: string;
  booking_id: string;
  customer_id: string;
  phone_ciphertext: string;
  start_time: Date;
  doctor_name: string;
  doctor_name_ar: string | null;
  timezone: string;
}

const getReminderLanguage = async (customerId: string): Promise<ReminderLanguage> => {
  const result = await pool.query<{ customer_language: string | null }>(
    `SELECT customer_language
     FROM engagement.conversations
     WHERE customer_id = $1
       AND customer_language IN ('en', 'ar')
     ORDER BY last_activity_at DESC
     LIMIT 1`,
    [customerId],
  );
  return result.rows[0]?.customer_language === 'ar' ? 'ar' : 'en';
};

const claimDueReminders = async (): Promise<ReminderRow[]> => {
  const result = await pool.query<ReminderRow>(
    `SELECT
       job.id AS job_id,
       booking.id AS booking_id,
       booking.customer_id,
       booking.phone_ciphertext,
       booking.starts_at AS start_time,
       person.display_name AS doctor_name,
       person.professional_data->>'display_name_ar' AS doctor_name_ar,
       profile.timezone
     FROM engagement.claim_due_notification_jobs('reminder', now(), 100) AS job
     JOIN scheduling.bookings AS booking ON booking.id = job.booking_id
     JOIN business.people AS person ON person.id = booking.person_id
     JOIN business.profile AS profile ON profile.id = 1
     WHERE job.job_type = 'reminder'
       AND booking.status = 'confirmed'
       AND booking.starts_at > now()
       AND booking.customer_id IS NOT NULL
       AND booking.phone_ciphertext IS NOT NULL`,
  );
  return result.rows;
};

const reminderIsStillCurrent = async (row: ReminderRow): Promise<boolean> => {
  const result = await pool.query(
    `SELECT 1
     FROM engagement.notification_jobs AS job
     JOIN scheduling.bookings AS booking ON booking.id = job.booking_id
     WHERE job.id = $1
       AND job.status = 'attempted'
       AND booking.id = $2
       AND booking.status = 'confirmed'
       AND booking.starts_at = $3
       AND booking.starts_at > now()`,
    [row.job_id, row.booking_id, row.start_time],
  );
  return Boolean(result.rowCount);
};

const finishJob = async (
  jobId: string,
  status: 'sent' | 'failed',
  messageId?: string,
  failureCode?: string,
) => {
  await pool.query(
    `UPDATE engagement.notification_jobs
     SET status = $2,
         message_id = $3,
         sent_at = CASE WHEN $2 = 'sent' THEN now() ELSE NULL END,
         failure_code = $4,
         updated_at = now()
     WHERE id = $1 AND status = 'attempted'`,
    [jobId, status, messageId ?? null, failureCode ?? null],
  );
};

export const runReminderCycle = async () => {
  const reminders = await claimDueReminders();
  for (const row of reminders) {
    try {
      const patientPhone = decryptExternalId(row.phone_ciphertext);
      const language = await getReminderLanguage(row.customer_id);
      const time = formatReminderAppointmentTime(
        new Date(row.start_time),
        language,
        row.timezone
      );
      if (!(await reminderIsStillCurrent(row))) {
        await finishJob(row.job_id, 'failed', undefined, 'booking_changed');
        continue;
      }

      const delivery = await sendWhatsAppAppointmentReminder(
        patientPhone,
        language === 'ar' ? (row.doctor_name_ar ?? row.doctor_name) : row.doctor_name,
        time,
        language,
      );
      let messageId: string | undefined;
      try {
        messageId = await recordOutboundMessage({
          channelIdentityId: row.customer_id,
          channel: 'whatsapp',
          providerMessageId: delivery.providerMessageId,
          purpose: 'reminder',
          status: 'sent',
          appointmentId: row.booking_id,
        });
      } catch (error) {
        console.error(
          '[Reminders] Delivery telemetry failed:',
          error instanceof Error ? error.message : 'unknown error',
        );
      }
      await finishJob(row.job_id, 'sent', messageId);
    } catch (error) {
      await finishJob(row.job_id, 'failed', undefined, 'delivery_failed').catch(() => undefined);
      console.error(
        '[Reminders] Delivery attempt failed:',
        error instanceof Error ? error.message : 'unknown error',
      );
    }
  }
};

export const startReminderService = (): void => {
  // Reminder lead time is anchored in UTC by the scheduling trigger, so an
  // hourly schedule fires whenever that happens to land. For a 09:00 clinic
  // appointment that is 00:00 local, waking the patient at midnight and
  // training them to mute the sender. Poll on local hours instead so sends land
  // between 08:00 and 20:00 clinic time.
  const scheduleCycle = (timezone: string): void => {
    cron.schedule(
      '0 8-20 * * *',
      () => {
        void runReminderCycle().catch((error) => {
          console.error(
            '[Reminders] Cycle failed:',
            error instanceof Error ? error.message : 'unknown error',
          );
        });
      },
      {
        name: 'appointment-reminders',
        timezone,
        noOverlap: true,
      },
    );
  };

  void getClinicIdentity()
    .then((clinic) => scheduleCycle(clinic.timezone))
    .catch((error) => {
      // Never leave reminders unscheduled: fall back to the clinic's home zone so
      // a transient config read cannot silence the feature entirely.
      console.error(
        '[Reminders] Falling back to the default clinic timezone:',
        error instanceof Error ? error.message : 'unknown error',
      );
      scheduleCycle(DEFAULT_CLINIC_TIME_ZONE);
    });
};
