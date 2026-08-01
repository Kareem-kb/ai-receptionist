import cron from 'node-cron';
import { pool } from '@/platform/database/pool.js';
import { getClinicIdentity } from '@/features/clinic/clinic.service.js';
import { decryptExternalId } from '@/features/identity/identity-crypto.js';
import { recordOutboundMessage } from '@/platform/observability/telemetry.js';
import {
  sendWhatsAppReviewRequest,
  type WhatsAppTemplateLanguage,
} from '@/features/messaging/channels/whatsapp.js';

interface ReviewRequestRow {
  job_id: string;
  booking_id: string;
  customer_id: string;
  patient_name: string;
  phone_ciphertext: string;
}

const getReviewRequestLanguage = async (
  customerId: string,
): Promise<WhatsAppTemplateLanguage> => {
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

const claimDueReviewRequests = async (): Promise<ReviewRequestRow[]> => {
  const result = await pool.query<ReviewRequestRow>(
    `SELECT
       job.id AS job_id,
       booking.id AS booking_id,
       booking.customer_id,
       COALESCE(booking.customer_name_snapshot, customer.display_name, '') AS patient_name,
       booking.phone_ciphertext
     FROM engagement.claim_due_notification_jobs('review_request', now(), 100) AS job
     JOIN scheduling.bookings AS booking ON booking.id = job.booking_id
     JOIN engagement.customers AS customer ON customer.id = booking.customer_id
     WHERE booking.status = 'completed'
       AND booking.phone_ciphertext IS NOT NULL`,
  );
  return result.rows;
};

const reviewRequestIsStillCurrent = async (row: ReviewRequestRow): Promise<boolean> => {
  const result = await pool.query(
    `SELECT 1
     FROM engagement.notification_jobs AS job
     JOIN scheduling.bookings AS booking ON booking.id = job.booking_id
     WHERE job.id = $1
       AND job.status = 'attempted'
       AND booking.id = $2
       AND booking.status = 'completed'`,
    [row.job_id, row.booking_id],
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

export const runReviewRequestCycle = async (): Promise<void> => {
  const requests = await claimDueReviewRequests();
  for (const row of requests) {
    try {
      if (!(await reviewRequestIsStillCurrent(row))) {
        await finishJob(row.job_id, 'failed', undefined, 'booking_changed');
        continue;
      }
      const patientPhone = decryptExternalId(row.phone_ciphertext);
      const language = await getReviewRequestLanguage(row.customer_id);
      const delivery = await sendWhatsAppReviewRequest(
        patientPhone,
        row.patient_name,
        language,
      );
      let messageId: string | undefined;
      try {
        messageId = await recordOutboundMessage({
          channelIdentityId: row.customer_id,
          channel: 'whatsapp',
          providerMessageId: delivery.providerMessageId,
          purpose: 'review_request',
          status: 'sent',
          appointmentId: row.booking_id,
        });
      } catch (error) {
        console.error(
          '[Review requests] Telemetry failed:',
          error instanceof Error ? error.message : 'unknown error',
        );
      }
      await finishJob(row.job_id, 'sent', messageId);
    } catch (error) {
      await finishJob(row.job_id, 'failed', undefined, 'delivery_failed').catch(() => undefined);
      console.error(
        '[Review requests] Delivery attempt failed:',
        error instanceof Error ? error.message : 'unknown error',
      );
    }
  }
};

export const startReviewRequestService = async () => {
  const clinic = await getClinicIdentity();
  cron.schedule(
    '0 11,20 * * *',
    () => {
      void runReviewRequestCycle().catch((error) => {
        console.error(
          '[Review requests] Cycle failed:',
          error instanceof Error ? error.message : 'unknown error',
        );
      });
    },
    {
      name: 'booking-review-requests',
      timezone: clinic.timezone,
      noOverlap: true,
    },
  );
};
