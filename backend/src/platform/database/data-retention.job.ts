import cron from 'node-cron';
import { pool } from './pool.js';

export const cleanupExpiredOperationalData = async (): Promise<void> => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT automation.delete_expired_operational_data(now(), 5000)`);
    // Keep a minimal message envelope for delivery reporting while removing raw
    // content and provider payload after the four-month WhatsApp retention period.
    await client.query(
      `UPDATE engagement.messages
       SET content_text = NULL,
           provider_payload = NULL,
           updated_at = now()
       WHERE created_at < now() - interval '4 months'
         AND (content_text IS NOT NULL OR provider_payload IS NOT NULL)`,
    );
    await client.query(
      `DELETE FROM engagement.verification_challenges
       WHERE created_at < now() - interval '30 days'`,
    );
    await client.query(
      `DELETE FROM engagement.webhook_events
       WHERE received_at < now() - interval '30 days'`,
    );

    const expiredThreads = await client.query<{ thread_id: string }>(
      `SELECT thread_id
       FROM public.checkpoints
       GROUP BY thread_id
       HAVING MAX((checkpoint->>'ts')::timestamptz) < now() - interval '24 hours'`,
    );
    const threadIds = expiredThreads.rows.map((row) => row.thread_id);
    if (threadIds.length) {
      await client.query(`DELETE FROM public.checkpoint_writes WHERE thread_id = ANY($1::text[])`, [threadIds]);
      await client.query(`DELETE FROM public.checkpoint_blobs WHERE thread_id = ANY($1::text[])`, [threadIds]);
      await client.query(`DELETE FROM public.checkpoints WHERE thread_id = ANY($1::text[])`, [threadIds]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

export const startDataRetentionService = (): void => {
  cron.schedule('30 21 * * *', () => {
    void cleanupExpiredOperationalData().catch((error) => {
      console.error('[Maintenance] Cleanup failed:', error instanceof Error ? error.message : 'unknown error');
    });
  }, { timezone: 'UTC' });
};
