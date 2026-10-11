import cron from 'node-cron';
import { pool } from './pool.js';
import { checkpointer } from './checkpointer.js';

export const cleanupExpiredOperationalData = async (): Promise<void> => {
  const client = await pool.connect();
  let expiredThreadIds: string[];
  try {
    await client.query('BEGIN');
    await client.query(`SELECT automation.delete_expired_operational_data(now(), 5000)`);
    // Scrub the provider payload after the four-month WhatsApp retention period.
    // The previous WHERE also tested content_text, but no code path ever wrote
    // that column, so the clause was a permanent no-op that looked like it was
    // implementing content retention.
    //
    // NOTE: provider_payload is currently the only place the channel is
    // recorded (engagement.conversations has no channel column) and the
    // insights queries read it via
    // COALESCE(provider_payload->>'channel', 'whatsapp'). Nulling it makes every
    // website message older than four months report as WhatsApp. Promoting
    // channel to a real column on engagement.messages is the follow-up.
    await client.query(
      `UPDATE engagement.messages
       SET provider_payload = NULL,
           updated_at = now()
       WHERE created_at < now() - interval '4 months'
         AND provider_payload IS NOT NULL`
    );
    await client.query(
      `DELETE FROM engagement.verification_challenges
       WHERE created_at < now() - interval '30 days'`
    );
    await client.query(
      `DELETE FROM engagement.webhook_events
       WHERE received_at < now() - interval '30 days'`
    );

    const expiredThreads = await client.query<{ thread_id: string }>(
      `SELECT thread_id
       FROM public.checkpoints
       GROUP BY thread_id
       HAVING MAX((checkpoint->>'ts')::timestamptz) < now() - interval '24 hours'`
    );
    expiredThreadIds = expiredThreads.rows.map((row) => row.thread_id);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  for (const threadId of expiredThreadIds) {
    await checkpointer.deleteThread(threadId);
  }
};

export const startDataRetentionService = (): void => {
  cron.schedule(
    '30 21 * * *',
    () => {
      void cleanupExpiredOperationalData().catch((error) => {
        console.error(
          '[Maintenance] Cleanup failed:',
          error instanceof Error ? error.message : 'unknown error'
        );
      });
    },
    { timezone: 'UTC' }
  );
};
