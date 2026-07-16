import cron from 'node-cron';
import { pool } from '@/platform/database/pool.js';

export const rollupDailyUsage = async (): Promise<void> => {
  await pool.query(
    `WITH target AS (
       SELECT ((now() AT TIME ZONE 'Asia/Riyadh')::date - 1) AS day
     ), channels(channel) AS (
       VALUES ('whatsapp'::text), ('instagram'::text), ('website'::text)
     ), conversation_counts AS (
       SELECT channel, COUNT(*)::int AS conversations
       FROM private.conversations, target
       WHERE (started_at AT TIME ZONE 'Asia/Riyadh')::date = target.day
       GROUP BY channel
     ), message_counts AS (
       SELECT channel, COUNT(*)::int AS messages
       FROM private.channel_messages, target
       WHERE (created_at AT TIME ZONE 'Asia/Riyadh')::date = target.day
       GROUP BY channel
     ), run_counts AS (
       SELECT channel,
              COUNT(*)::int AS runs,
              COUNT(*) FILTER (WHERE status = 'succeeded')::int AS successful_runs
       FROM private.ai_runs, target
       WHERE (started_at AT TIME ZONE 'Asia/Riyadh')::date = target.day
       GROUP BY channel
     ), booking_counts AS (
       SELECT runs.channel, COUNT(*)::int AS bookings
       FROM private.appointment_events events
       JOIN private.ai_runs runs ON runs.id = events.ai_run_id
       CROSS JOIN target
       WHERE events.event_type = 'created'
         AND (events.occurred_at AT TIME ZONE 'Asia/Riyadh')::date = target.day
       GROUP BY runs.channel
     ), cost_counts AS (
       SELECT runs.channel,
              COALESCE(SUM(costs.input_tokens), 0)::bigint AS input_tokens,
              COALESCE(SUM(costs.output_tokens), 0)::bigint AS output_tokens,
              COALESCE(SUM(costs.actual_cost_microusd), 0)::bigint AS actual_cost,
              COALESCE(SUM(costs.billable_cost_microusd), 0)::bigint AS billable_cost
       FROM private.usage_cost_events costs
       JOIN private.ai_runs runs ON runs.id = costs.ai_run_id
       CROSS JOIN target
       WHERE (costs.occurred_at AT TIME ZONE 'Asia/Riyadh')::date = target.day
       GROUP BY runs.channel
     )
     INSERT INTO private.daily_usage_rollups (
       day, channel, provider, model, intent, conversations, messages, runs,
       successful_runs, bookings, input_tokens, output_tokens,
       actual_cost_microusd, billable_cost_microusd
     )
     SELECT target.day, channels.channel, 'all', 'all', 'all',
            COALESCE(conversation_counts.conversations, 0),
            COALESCE(message_counts.messages, 0),
            COALESCE(run_counts.runs, 0),
            COALESCE(run_counts.successful_runs, 0),
            COALESCE(booking_counts.bookings, 0),
            COALESCE(cost_counts.input_tokens, 0),
            COALESCE(cost_counts.output_tokens, 0),
            COALESCE(cost_counts.actual_cost, 0),
            COALESCE(cost_counts.billable_cost, 0)
     FROM target
     CROSS JOIN channels
     LEFT JOIN conversation_counts USING (channel)
     LEFT JOIN message_counts USING (channel)
     LEFT JOIN run_counts USING (channel)
     LEFT JOIN booking_counts USING (channel)
     LEFT JOIN cost_counts USING (channel)
     ON CONFLICT (day, channel, provider, model, intent) DO UPDATE SET
       conversations = EXCLUDED.conversations,
       messages = EXCLUDED.messages,
       runs = EXCLUDED.runs,
       successful_runs = EXCLUDED.successful_runs,
       bookings = EXCLUDED.bookings,
       input_tokens = EXCLUDED.input_tokens,
       output_tokens = EXCLUDED.output_tokens,
       actual_cost_microusd = EXCLUDED.actual_cost_microusd,
       billable_cost_microusd = EXCLUDED.billable_cost_microusd`,
  );

  await pool.query(
    `WITH target AS (
       SELECT ((now() AT TIME ZONE 'Asia/Riyadh')::date - 1) AS day
     ), intent_metrics AS (
       SELECT runs.channel, COALESCE(runs.intent, 'other') AS intent,
              COUNT(DISTINCT runs.conversation_id)::int AS conversations,
              COUNT(DISTINCT runs.id)::int AS runs,
              COUNT(DISTINCT runs.id) FILTER (WHERE runs.status = 'succeeded')::int AS successful_runs,
              COUNT(DISTINCT calls.ai_run_id) FILTER (
                WHERE calls.tool_name = 'book_appointment' AND calls.status = 'succeeded'
              )::int AS bookings
       FROM private.ai_runs runs
       CROSS JOIN target
       LEFT JOIN private.ai_tool_calls calls ON calls.ai_run_id = runs.id
       WHERE (runs.started_at AT TIME ZONE 'Asia/Riyadh')::date = target.day
       GROUP BY runs.channel, COALESCE(runs.intent, 'other')
     )
     INSERT INTO private.daily_usage_rollups (
       day, channel, provider, model, intent, conversations, runs,
       successful_runs, bookings
     )
     SELECT target.day, channel, 'all', 'all', intent, conversations, runs,
            successful_runs, bookings
     FROM target CROSS JOIN intent_metrics
     ON CONFLICT (day, channel, provider, model, intent) DO UPDATE SET
       conversations = EXCLUDED.conversations,
       runs = EXCLUDED.runs,
       successful_runs = EXCLUDED.successful_runs,
       bookings = EXCLUDED.bookings`,
  );

  await pool.query(
    `WITH target AS (
       SELECT ((now() AT TIME ZONE 'Asia/Riyadh')::date - 1) AS day
     ), provider_metrics AS (
       SELECT runs.channel, costs.provider, costs.service AS model,
              COUNT(DISTINCT runs.id)::int AS runs,
              COUNT(DISTINCT runs.id) FILTER (WHERE runs.status = 'succeeded')::int AS successful_runs,
              COALESCE(SUM(costs.input_tokens), 0)::bigint AS input_tokens,
              COALESCE(SUM(costs.output_tokens), 0)::bigint AS output_tokens,
              COALESCE(SUM(costs.actual_cost_microusd), 0)::bigint AS actual_cost,
              COALESCE(SUM(costs.billable_cost_microusd), 0)::bigint AS billable_cost
       FROM private.usage_cost_events costs
       JOIN private.ai_runs runs ON runs.id = costs.ai_run_id
       CROSS JOIN target
       WHERE (costs.occurred_at AT TIME ZONE 'Asia/Riyadh')::date = target.day
       GROUP BY runs.channel, costs.provider, costs.service
     )
     INSERT INTO private.daily_usage_rollups (
       day, channel, provider, model, intent, runs, successful_runs,
       input_tokens, output_tokens, actual_cost_microusd, billable_cost_microusd
     )
     SELECT target.day, channel, provider, model, 'all', runs, successful_runs,
            input_tokens, output_tokens, actual_cost, billable_cost
     FROM target CROSS JOIN provider_metrics
     ON CONFLICT (day, channel, provider, model, intent) DO UPDATE SET
       runs = EXCLUDED.runs,
       successful_runs = EXCLUDED.successful_runs,
       input_tokens = EXCLUDED.input_tokens,
       output_tokens = EXCLUDED.output_tokens,
       actual_cost_microusd = EXCLUDED.actual_cost_microusd,
       billable_cost_microusd = EXCLUDED.billable_cost_microusd`,
  );
};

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

export const startMaintenanceService = () => {
  cron.schedule('15 21 * * *', () => {
    void rollupDailyUsage().catch((error) => {
      console.error('[Maintenance] Daily usage rollup failed:', error instanceof Error ? error.message : 'unknown error');
    });
  }, { timezone: 'UTC' });
  cron.schedule('30 21 * * *', () => {
    void cleanupExpiredOperationalData().catch((error) => {
      console.error('[Maintenance] Cleanup failed:', error instanceof Error ? error.message : 'unknown error');
    });
  }, { timezone: 'UTC' });
};
