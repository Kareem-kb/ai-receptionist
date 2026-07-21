import cron from 'node-cron';
import { pool } from '@/platform/database/pool.js';
import { CLINIC_TIME_ZONE } from '@/platform/time/clinic-time.js';
import { getOrCreateChannelIdentity } from '@/features/identity/identity.service.js';
import { recordOutboundMessage } from '@/platform/observability/telemetry.js';
import {
  sendWhatsAppReviewRequest,
  type WhatsAppTemplateLanguage,
} from '@/features/messaging/channels/whatsapp.js';

interface ReviewRequestRow {
  id: string;
  patient_name: string;
  patient_phone: string;
}

const getReviewRequestLanguage = async (
  channelIdentityId: string
): Promise<WhatsAppTemplateLanguage> => {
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

const claimDueReviewRequests = async (): Promise<ReviewRequestRow[]> => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query<ReviewRequestRow>(
      `WITH due AS (
         SELECT appointments.id
         FROM public.appointments appointments
         WHERE appointments.status = 'completed'
           AND appointments.review_request_sent_at IS NULL
           AND appointments.review_request_attempted_at IS NULL
         ORDER BY appointments.updated_at
         FOR UPDATE SKIP LOCKED
         LIMIT 500
       ), claimed AS (
         UPDATE public.appointments appointments
         SET review_request_attempted_at = now()
         FROM due
         WHERE appointments.id = due.id
         RETURNING appointments.id, appointments.patient_name, appointments.patient_phone
       )
       SELECT id, patient_name, patient_phone FROM claimed`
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

const reviewRequestIsStillCurrent = async (appointmentId: string): Promise<boolean> => {
  const result = await pool.query<{ id: string }>(
    `SELECT id
     FROM public.appointments
     WHERE id = $1
       AND status = 'completed'
       AND review_request_sent_at IS NULL
       AND review_request_attempted_at IS NOT NULL`,
    [appointmentId]
  );
  return result.rows.length === 1;
};

export const runReviewRequestCycle = async (): Promise<void> => {
  const requests = await claimDueReviewRequests();
  for (const row of requests) {
    let providerAccepted = false;
    try {
      const identity = await getOrCreateChannelIdentity({
        channel: 'whatsapp',
        channelAccountId: 'default',
        externalUserId: row.patient_phone.replace(/^\+/, ''),
        verifiedByChannel: true,
      });
      const language = await getReviewRequestLanguage(identity.id);
      if (!(await reviewRequestIsStillCurrent(row.id))) continue;

      const delivery = await sendWhatsAppReviewRequest(
        row.patient_phone,
        row.patient_name,
        language
      );
      providerAccepted = true;
      await pool.query(
        `UPDATE public.appointments
         SET review_request_sent_at = now()
         WHERE id = $1
           AND status = 'completed'
           AND review_request_sent_at IS NULL
           AND review_request_attempted_at IS NOT NULL`,
        [row.id]
      );
      await recordOutboundMessage({
        channelIdentityId: identity.id,
        channel: 'whatsapp',
        providerMessageId: delivery.providerMessageId,
        purpose: 'review_request',
        status: 'sent',
        appointmentId: row.id,
      }).catch((error) => {
        console.error(
          '[Review requests] Telemetry failed:',
          error instanceof Error ? error.message : 'unknown error'
        );
      });
    } catch (error) {
      console.error(
        providerAccepted
          ? '[Review requests] Post-delivery persistence failed; attempt will not be resent automatically:'
          : '[Review requests] Delivery attempt failed; automatic retry is disabled to prevent duplicates:',
        error instanceof Error ? error.message : 'unknown error'
      );
    }
  }
};

export const startReviewRequestService = () => {
  cron.schedule(
    '0 11,20 * * *',
    () => {
      void runReviewRequestCycle().catch((error) => {
        console.error(
          '[Review requests] Cycle failed:',
          error instanceof Error ? error.message : 'unknown error'
        );
      });
    },
    {
      name: 'appointment-review-requests',
      timezone: CLINIC_TIME_ZONE,
      noOverlap: true,
    }
  );
};
