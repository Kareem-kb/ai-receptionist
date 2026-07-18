import cron from 'node-cron';
import { pool } from './pool.js';

export const cleanupExpiredOperationalData = async (): Promise<void> => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`DELETE FROM private.usage_cost_events WHERE occurred_at < now() - interval '90 days'`);
    await client.query(`DELETE FROM private.appointment_events WHERE occurred_at < now() - interval '90 days'`);
    await client.query(`DELETE FROM private.channel_messages WHERE created_at < now() - interval '90 days'`);
    await client.query(`DELETE FROM private.ai_runs WHERE started_at < now() - interval '90 days'`);
    await client.query(`DELETE FROM private.conversations WHERE last_activity_at < now() - interval '90 days'`);
    await client.query(`DELETE FROM private.identity_verification_challenges WHERE created_at < now() - interval '30 days'`);
    await client.query(`DELETE FROM private.daily_usage_rollups WHERE day < (now() AT TIME ZONE 'Asia/Riyadh')::date - 396`);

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
