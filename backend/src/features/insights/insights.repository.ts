import { pool } from '@/platform/database/pool.js';

export interface InsightsRange {
  from: string;
  to: string;
  channel: 'all' | 'whatsapp' | 'instagram' | 'website';
}

const channelExpression = `COALESCE(run.input_payload->>'channel', 'whatsapp')`;

export const getBillingMarkupPercent = (env: NodeJS.ProcessEnv = process.env): number => {
  const parsed = Number(env.BILLING_MARKUP_PERCENT ?? '15');
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1000 ? parsed : 15;
};

export const getDashboardInsights = async (range: InsightsRange) => {
  const values = [range.from, range.to, range.channel];
  const costValues = [...values, getBillingMarkupPercent()];
  const [
    aiResult,
    bookingResult,
    dailyResult,
    channelResult,
    intentResult,
    toolResult,
    departmentResult,
    healthResult,
  ] = await Promise.all([
    pool.query(
      `WITH runs AS (
         SELECT run.*
         FROM automation.ai_runs AS run
         JOIN business.profile AS profile ON profile.id = 1
         WHERE (run.started_at AT TIME ZONE profile.timezone)::date
               BETWEEN $1::date AND $2::date
           AND ($3 = 'all' OR ${channelExpression} = $3)
       ),
       inbound AS (
         SELECT count(*)::int AS count
         FROM engagement.messages AS message
         JOIN business.profile AS profile ON profile.id = 1
         WHERE message.direction = 'inbound'
           AND (message.created_at AT TIME ZONE profile.timezone)::date
               BETWEEN $1::date AND $2::date
           AND (
             $3 = 'all'
             OR COALESCE(message.provider_payload->>'channel', 'whatsapp') = $3
           )
       ),
       tool_events AS (
         SELECT run.id AS ai_run_id, event.value
         FROM runs AS run
         CROSS JOIN LATERAL jsonb_array_elements(
           COALESCE(run.tool_calls, '[]'::jsonb)
         ) AS event(value)
       )
       SELECT
         count(DISTINCT run.conversation_id)::int AS conversations,
         inbound.count AS inbound_messages,
         count(*)::int AS ai_runs,
         count(*) FILTER (WHERE run.status = 'succeeded')::int AS successful_runs,
         count(*) FILTER (WHERE run.status = 'failed')::int AS failed_runs,
         (
           SELECT count(DISTINCT ai_run_id)::int
           FROM tool_events
           WHERE value->>'event' = 'completed'
             AND value->>'toolName' = 'book_appointment'
             AND COALESCE((value->>'failed')::boolean, false) = false
         ) AS booked_conversations,
         (
           SELECT count(*)::int FROM tool_events
           WHERE value->>'event' = 'started'
             AND value->>'toolName' = 'check_availability'
         ) AS availability_checks,
         (
           SELECT count(*)::int FROM tool_events
           WHERE value->>'event' = 'started'
             AND value->>'toolName' = 'book_appointment'
         ) AS booking_attempts,
         count(DISTINCT run.conversation_id) FILTER (
           WHERE run.output_payload->>'intent' IN ('booking', 'availability')
         )::int AS booking_intent_conversations,
         (
           SELECT count(*)::int FROM tool_events
           WHERE value->>'event' = 'completed'
             AND value->>'toolName' IN (
               'book_appointment', 'cancel_appointment', 'reschedule_appointment'
             )
             AND COALESCE((value->>'failed')::boolean, false) = false
         ) AS successful_actions,
         (
           SELECT count(*)::int FROM tool_events
           WHERE value->>'event' = 'completed'
             AND value->>'toolName' IN (
               'book_appointment', 'cancel_appointment', 'reschedule_appointment'
             )
         ) AS total_actions,
         COALESCE(sum(run.input_tokens), 0)::bigint AS input_tokens,
         COALESCE(sum(run.output_tokens), 0)::bigint AS output_tokens,
         COALESCE(sum(
           COALESCE((run.output_payload#>>'{usage,estimatedCostMicrousd}')::numeric, 0)
           + COALESCE((
             SELECT sum((external.value->>'actualCostMicrousd')::numeric)
             FROM jsonb_array_elements(
               COALESCE(run.output_payload->'externalUsage', '[]'::jsonb)
             ) AS external(value)
           ), 0)
         ), 0)::bigint AS actual_cost_microusd,
         COALESCE(sum(
           round((
             COALESCE((run.output_payload#>>'{usage,estimatedCostMicrousd}')::numeric, 0)
             + COALESCE((
               SELECT sum((external.value->>'actualCostMicrousd')::numeric)
               FROM jsonb_array_elements(
                 COALESCE(run.output_payload->'externalUsage', '[]'::jsonb)
               ) AS external(value)
             ), 0)
           ) * (1 + $4::numeric / 100))
         ), 0)::bigint AS billable_cost_microusd
       FROM runs AS run
       CROSS JOIN inbound
       GROUP BY inbound.count`,
      costValues
    ),
    pool.query(
      `WITH filtered AS (
         SELECT booking.*
         FROM scheduling.bookings AS booking
         JOIN business.profile AS profile ON profile.id = 1
         WHERE (booking.created_at AT TIME ZONE profile.timezone)::date
               BETWEEN $1::date AND $2::date
           AND (
             $3 = 'all'
             OR EXISTS (
               SELECT 1
               FROM engagement.messages AS message
               WHERE message.booking_id = booking.id
                 AND COALESCE(message.provider_payload->>'channel', 'whatsapp') = $3
             )
           )
       ),
       first_bookings AS (
         SELECT customer_id, min(created_at) AS first_in_range
         FROM filtered
         WHERE customer_id IS NOT NULL
         GROUP BY customer_id
       ),
       repeat_customers AS (
         SELECT count(*)::int AS count
         FROM first_bookings AS current
         WHERE EXISTS (
           SELECT 1
           FROM scheduling.bookings AS previous
           WHERE previous.customer_id = current.customer_id
             AND previous.created_at < current.first_in_range
         )
       ),
       reminder AS (
         SELECT
           count(*) FILTER (WHERE message.status IN ('delivered', 'read'))::int AS delivered,
           count(*)::int AS sent
         FROM engagement.messages AS message
         JOIN business.profile AS profile ON profile.id = 1
         WHERE message.purpose = 'reminder'
           AND (message.created_at AT TIME ZONE profile.timezone)::date
               BETWEEN $1::date AND $2::date
           AND (
             $3 = 'all'
             OR COALESCE(message.provider_payload->>'channel', 'whatsapp') = $3
           )
       )
       SELECT
         count(*)::int AS total,
         count(*) FILTER (WHERE status = 'confirmed')::int AS scheduled,
         count(*) FILTER (
           WHERE status = 'cancelled' AND replaced_by_booking_id IS NULL
         )::int AS cancelled,
         count(*) FILTER (
           WHERE status = 'cancelled' AND replaced_by_booking_id IS NOT NULL
         )::int AS rescheduled,
         count(*) FILTER (WHERE status = 'completed')::int AS completed,
         count(*) FILTER (WHERE status = 'no_show')::int AS no_show,
         count(DISTINCT customer_id)::int AS unique_patients,
         repeat_customers.count AS repeat_patients,
         reminder.delivered AS reminders_delivered,
         reminder.sent AS reminders_sent
       FROM filtered
       CROSS JOIN repeat_customers
       CROSS JOIN reminder
       GROUP BY repeat_customers.count, reminder.delivered, reminder.sent`,
      values
    ),
    pool.query(
      `WITH days AS (
         SELECT generate_series($1::date, $2::date, interval '1 day')::date AS day
       ),
       messages AS (
         SELECT
           (message.created_at AT TIME ZONE profile.timezone)::date AS day,
           count(*)::int AS count
         FROM engagement.messages AS message
         JOIN business.profile AS profile ON profile.id = 1
         WHERE message.direction = 'inbound'
           AND (message.created_at AT TIME ZONE profile.timezone)::date
               BETWEEN $1::date AND $2::date
           AND (
             $3 = 'all'
             OR COALESCE(message.provider_payload->>'channel', 'whatsapp') = $3
           )
         GROUP BY 1
       ),
       bookings AS (
         SELECT
           (booking.created_at AT TIME ZONE profile.timezone)::date AS day,
           count(*)::int AS count
         FROM scheduling.bookings AS booking
         JOIN business.profile AS profile ON profile.id = 1
         WHERE (booking.created_at AT TIME ZONE profile.timezone)::date
               BETWEEN $1::date AND $2::date
           AND (
             $3 = 'all'
             OR EXISTS (
               SELECT 1 FROM engagement.messages AS message
               WHERE message.booking_id = booking.id
                 AND COALESCE(message.provider_payload->>'channel', 'whatsapp') = $3
             )
           )
         GROUP BY 1
       )
       SELECT
         days.day::text,
         COALESCE(messages.count, 0)::int AS messages,
         COALESCE(bookings.count, 0)::int AS bookings
       FROM days
       LEFT JOIN messages USING (day)
       LEFT JOIN bookings USING (day)
       ORDER BY days.day`,
      values
    ),
    pool.query(
      `WITH channels(channel) AS (
         VALUES ('whatsapp'::text), ('instagram'::text), ('website'::text)
       ),
       runs AS (
         SELECT
           run.id,
           run.conversation_id,
           run.tool_calls,
           ${channelExpression} AS channel,
           (
             COALESCE((run.output_payload#>>'{usage,estimatedCostMicrousd}')::numeric, 0)
             + COALESCE((
               SELECT sum((external.value->>'actualCostMicrousd')::numeric)
               FROM jsonb_array_elements(
                 COALESCE(run.output_payload->'externalUsage', '[]'::jsonb)
               ) AS external(value)
             ), 0)
           ) AS provider_cost_microusd
         FROM automation.ai_runs AS run
         JOIN business.profile AS profile ON profile.id = 1
         WHERE (run.started_at AT TIME ZONE profile.timezone)::date
               BETWEEN $1::date AND $2::date
       ),
       tool_events AS (
         SELECT run.channel, run.id AS ai_run_id, event.value
         FROM runs AS run
         CROSS JOIN LATERAL jsonb_array_elements(
           COALESCE(run.tool_calls, '[]'::jsonb)
         ) AS event(value)
       ),
       run_summary AS (
         SELECT
           channel,
           count(DISTINCT conversation_id)::int AS conversations,
           COALESCE(sum(provider_cost_microusd), 0)::bigint AS actual_cost_microusd,
           COALESCE(sum(
             round(provider_cost_microusd * (1 + $3::numeric / 100))
           ), 0)::bigint AS billable_cost_microusd
         FROM runs
         GROUP BY channel
       ),
       booking_summary AS (
         SELECT
           channel,
           count(DISTINCT ai_run_id) FILTER (
             WHERE value->>'event' = 'completed'
               AND value->>'toolName' = 'book_appointment'
               AND COALESCE((value->>'failed')::boolean, false) = false
           )::int AS bookings
         FROM tool_events
         GROUP BY channel
       )
       SELECT
         channels.channel,
         COALESCE(run_summary.conversations, 0)::int AS conversations,
         COALESCE(booking_summary.bookings, 0)::int AS bookings,
         COALESCE(run_summary.actual_cost_microusd, 0)::bigint AS actual_cost_microusd,
         COALESCE(run_summary.billable_cost_microusd, 0)::bigint AS billable_cost_microusd
       FROM channels
       LEFT JOIN run_summary ON run_summary.channel = channels.channel
       LEFT JOIN booking_summary ON booking_summary.channel = channels.channel
       ORDER BY channels.channel`,
      [range.from, range.to, getBillingMarkupPercent()]
    ),
    pool.query(
      `SELECT
         COALESCE(run.output_payload->>'intent', 'other') AS intent,
         count(*)::int AS runs
       FROM automation.ai_runs AS run
       JOIN business.profile AS profile ON profile.id = 1
       WHERE (run.started_at AT TIME ZONE profile.timezone)::date
             BETWEEN $1::date AND $2::date
         AND ($3 = 'all' OR ${channelExpression} = $3)
       GROUP BY 1
       ORDER BY runs DESC, intent`,
      values
    ),
    pool.query(
      `SELECT event.value->>'toolName' AS tool_name, count(*)::int AS calls
       FROM automation.ai_runs AS run
       JOIN business.profile AS profile ON profile.id = 1
       CROSS JOIN LATERAL jsonb_array_elements(
         COALESCE(run.tool_calls, '[]'::jsonb)
       ) AS event(value)
       WHERE (run.started_at AT TIME ZONE profile.timezone)::date
             BETWEEN $1::date AND $2::date
         AND ($3 = 'all' OR ${channelExpression} = $3)
         AND event.value->>'event' = 'started'
       GROUP BY event.value->>'toolName'
       ORDER BY calls DESC, tool_name`,
      values
    ),
    pool.query(
      `SELECT
         COALESCE(person.professional_data->>'department', person.person_type) AS department,
         count(booking.id)::int AS appointments
       FROM business.people AS person
       JOIN business.profile AS profile ON profile.id = 1
       LEFT JOIN scheduling.bookings AS booking
         ON booking.person_id = person.id
        AND (booking.created_at AT TIME ZONE profile.timezone)::date
            BETWEEN $1::date AND $2::date
        AND (
          $3 = 'all'
          OR EXISTS (
            SELECT 1 FROM engagement.messages AS message
            WHERE message.booking_id = booking.id
              AND COALESCE(message.provider_payload->>'channel', 'whatsapp') = $3
          )
        )
       WHERE person.is_bookable
       GROUP BY 1
       ORDER BY appointments DESC, department`,
      values
    ),
    pool.query(
      `SELECT
         (
           SELECT count(*)::int
           FROM automation.ai_runs
           WHERE status = 'running' AND started_at < now() - interval '5 minutes'
         ) AS stuck_runs,
         (
           SELECT count(*)::int
           FROM engagement.messages
           WHERE status = 'failed' AND updated_at > now() - interval '24 hours'
         ) AS failed_messages_24h,
         pg_database_size(current_database())::bigint AS database_bytes`
    ),
  ]);

  const ai = aiResult.rows[0] ?? {};
  const appointments = bookingResult.rows[0] ?? {};
  return {
    range,
    ai: {
      ...ai,
      resolved_rate: ai.ai_runs ? Math.round((ai.successful_runs / ai.ai_runs) * 100) : 0,
      action_success_rate: ai.total_actions
        ? Math.round((ai.successful_actions / ai.total_actions) * 100)
        : 0,
    },
    funnel: {
      booking_intent_conversations: ai.booking_intent_conversations ?? 0,
      availability_checks: ai.availability_checks ?? 0,
      booking_attempts: ai.booking_attempts ?? 0,
      booked_conversations: ai.booked_conversations ?? 0,
      booking_conversion_rate: ai.booking_intent_conversations
        ? Math.round((ai.booked_conversations / ai.booking_intent_conversations) * 100)
        : 0,
    },
    cost: {
      actual_cost_microusd: Number(ai.actual_cost_microusd ?? 0),
      markup_microusd:
        Number(ai.billable_cost_microusd ?? 0) - Number(ai.actual_cost_microusd ?? 0),
      billable_cost_microusd: Number(ai.billable_cost_microusd ?? 0),
      cost_per_conversation_microusd: ai.conversations
        ? Math.round(Number(ai.billable_cost_microusd ?? 0) / ai.conversations)
        : 0,
      cost_per_successful_booking_microusd: ai.booked_conversations
        ? Math.round(Number(ai.billable_cost_microusd ?? 0) / ai.booked_conversations)
        : 0,
    },
    appointments: {
      ...appointments,
      repeat_patient_share: appointments.unique_patients
        ? Math.round((appointments.repeat_patients / appointments.unique_patients) * 100)
        : 0,
      reminder_delivery_rate: appointments.reminders_sent
        ? Math.round((appointments.reminders_delivered / appointments.reminders_sent) * 100)
        : 0,
    },
    daily_activity: dailyResult.rows,
    channel_breakdown: channelResult.rows,
    intent_breakdown: intentResult.rows,
    tool_breakdown: toolResult.rows,
    department_activity: departmentResult.rows,
    health: healthResult.rows[0],
  };
};
