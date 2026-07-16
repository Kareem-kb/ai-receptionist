import { pool } from '@/platform/database/pool.js';

export interface InsightsRange {
  from: string;
  to: string;
  channel: 'all' | 'whatsapp' | 'instagram' | 'website';
}

export const getDashboardInsights = async (range: InsightsRange) => {
  const values = [range.from, range.to, range.channel];
  const [
    aiResult,
    appointmentResult,
    dailyResult,
    channelResult,
    intentResult,
    toolResult,
    departmentResult,
    healthResult,
  ] = await Promise.all([
    pool.query(
      `WITH runs AS (
         SELECT * FROM private.ai_runs
         WHERE (started_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN $1::date AND $2::date
           AND (started_at AT TIME ZONE 'Asia/Riyadh')::date >= (now() AT TIME ZONE 'Asia/Riyadh')::date - 90
           AND ($3 = 'all' OR channel = $3)
       ), historical AS (
         SELECT COALESCE(SUM(conversations), 0)::int AS conversations,
                COALESCE(SUM(messages), 0)::int AS messages,
                COALESCE(SUM(runs), 0)::int AS runs,
                COALESCE(SUM(successful_runs), 0)::int AS successful_runs,
                COALESCE(SUM(bookings), 0)::int AS bookings,
                COALESCE(SUM(input_tokens), 0)::bigint AS input_tokens,
                COALESCE(SUM(output_tokens), 0)::bigint AS output_tokens,
                COALESCE(SUM(actual_cost_microusd), 0)::bigint AS actual_cost_microusd,
                COALESCE(SUM(billable_cost_microusd), 0)::bigint AS billable_cost_microusd
         FROM private.daily_usage_rollups
         WHERE day BETWEEN $1::date AND $2::date
           AND day < (now() AT TIME ZONE 'Asia/Riyadh')::date - 90
           AND provider = 'all' AND model = 'all' AND intent = 'all'
           AND ($3 = 'all' OR channel = $3)
       ), historical_booking_intent AS (
         SELECT COALESCE(SUM(conversations), 0)::int AS conversations
         FROM private.daily_usage_rollups
         WHERE day BETWEEN $1::date AND $2::date
           AND day < (now() AT TIME ZONE 'Asia/Riyadh')::date - 90
           AND provider = 'all' AND model = 'all' AND intent IN ('booking', 'availability')
           AND ($3 = 'all' OR channel = $3)
       ), conversations AS (
         SELECT DISTINCT conversation_id FROM runs
       ), messages AS (
         SELECT COUNT(*)::int AS inbound_messages
         FROM private.channel_messages
         WHERE direction = 'inbound'
           AND (created_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN $1::date AND $2::date
           AND (created_at AT TIME ZONE 'Asia/Riyadh')::date >= (now() AT TIME ZONE 'Asia/Riyadh')::date - 90
           AND ($3 = 'all' OR channel = $3)
       ), bookings AS (
         SELECT COUNT(*) FILTER (WHERE calls.tool_name = 'check_availability')::int AS availability_checks,
                COUNT(*) FILTER (WHERE calls.tool_name = 'book_appointment')::int AS booking_attempts,
                COUNT(DISTINCT calls.ai_run_id) FILTER (
                  WHERE calls.tool_name = 'book_appointment' AND calls.status = 'succeeded'
                )::int AS booked_conversations
         FROM private.ai_tool_calls calls JOIN runs ON runs.id = calls.ai_run_id
       ), booking_intent AS (
         SELECT COUNT(DISTINCT conversation_id)::int AS booking_intent_conversations
         FROM runs WHERE intent IN ('booking', 'availability')
       ), actions AS (
         SELECT COUNT(*) FILTER (WHERE calls.status = 'succeeded')::int AS successful_actions,
                COUNT(*)::int AS total_actions
         FROM private.ai_tool_calls calls JOIN runs ON runs.id = calls.ai_run_id
         WHERE calls.tool_name IN ('book_appointment', 'cancel_appointment', 'reschedule_appointment')
       ), costs AS (
         SELECT COALESCE(SUM(cost.input_tokens), 0)::bigint AS input_tokens,
                COALESCE(SUM(cost.output_tokens), 0)::bigint AS output_tokens,
                COALESCE(SUM(cost.actual_cost_microusd), 0)::bigint AS actual_cost_microusd,
                COALESCE(SUM(cost.billable_cost_microusd), 0)::bigint AS billable_cost_microusd
         FROM private.usage_cost_events cost JOIN runs ON runs.id = cost.ai_run_id
       ), run_summary AS (
         SELECT COUNT(*)::int AS runs,
                COUNT(*) FILTER (WHERE status = 'succeeded')::int AS successful_runs,
                COUNT(*) FILTER (WHERE status = 'failed')::int AS failed_runs
         FROM runs
       )
       SELECT
         (SELECT COUNT(*)::int FROM conversations) + historical.conversations AS conversations,
         messages.inbound_messages + historical.messages AS inbound_messages,
         run_summary.runs + historical.runs AS ai_runs,
         run_summary.successful_runs + historical.successful_runs AS successful_runs,
         run_summary.failed_runs
           + GREATEST(0, historical.runs - historical.successful_runs) AS failed_runs,
         bookings.booked_conversations + historical.bookings AS booked_conversations,
         bookings.availability_checks,
         bookings.booking_attempts,
         booking_intent.booking_intent_conversations + historical_booking_intent.conversations AS booking_intent_conversations,
         actions.successful_actions,
         actions.total_actions,
         costs.input_tokens + historical.input_tokens AS input_tokens,
         costs.output_tokens + historical.output_tokens AS output_tokens,
         costs.actual_cost_microusd + historical.actual_cost_microusd AS actual_cost_microusd,
         costs.billable_cost_microusd + historical.billable_cost_microusd AS billable_cost_microusd
       FROM run_summary CROSS JOIN messages CROSS JOIN bookings CROSS JOIN booking_intent CROSS JOIN actions CROSS JOIN costs
                        CROSS JOIN historical CROSS JOIN historical_booking_intent`,
      values
    ),
    pool.query(
      `WITH filtered AS (
         SELECT appointments.* FROM public.appointments appointments
         WHERE (appointments.created_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN $1::date AND $2::date
           AND (
             $3 = 'all' OR EXISTS (
               SELECT 1
               FROM private.appointment_events events
               JOIN private.ai_runs runs ON runs.id = events.ai_run_id
               WHERE events.appointment_id = appointments.id AND runs.channel = $3
             )
           )
       ), patients AS (
         SELECT COALESCE(customer_id::text, patient_phone) AS patient_key,
                MIN(created_at) AS first_in_range
         FROM filtered
         GROUP BY COALESCE(customer_id::text, patient_phone)
       ), repeat_patients AS (
         SELECT COUNT(*)::int AS count
         FROM patients
         WHERE EXISTS (
           SELECT 1 FROM public.appointments previous
           WHERE COALESCE(previous.customer_id::text, previous.patient_phone) = patients.patient_key
             AND previous.created_at < patients.first_in_range
         )
       ), reminder AS (
         SELECT COUNT(*) FILTER (WHERE status IN ('delivered', 'read'))::int AS delivered,
                COUNT(*)::int AS sent
         FROM private.channel_messages
         WHERE purpose = 'reminder'
           AND (created_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN $1::date AND $2::date
           AND ($3 = 'all' OR channel = $3)
       )
       SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status = 'scheduled')::int AS scheduled,
              COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
              COUNT(*) FILTER (WHERE status = 'rescheduled')::int AS rescheduled,
              COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
              COUNT(*) FILTER (WHERE status = 'no_show')::int AS no_show,
              COUNT(DISTINCT COALESCE(customer_id::text, patient_phone))::int AS unique_patients,
              repeat_patients.count AS repeat_patients,
              reminder.delivered AS reminders_delivered,
              reminder.sent AS reminders_sent
       FROM filtered CROSS JOIN reminder CROSS JOIN repeat_patients
       GROUP BY reminder.delivered, reminder.sent, repeat_patients.count`,
      values
    ),
    pool.query(
      `WITH days AS (
         SELECT generate_series(
           $1::date,
           $2::date,
           INTERVAL '1 day'
         )::date AS day
       ),
       messages AS (
         SELECT (created_at AT TIME ZONE 'Asia/Riyadh')::date AS day, COUNT(*)::int AS count
         FROM private.channel_messages
         WHERE direction = 'inbound'
           AND (created_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN $1::date AND $2::date
           AND (created_at AT TIME ZONE 'Asia/Riyadh')::date >= (now() AT TIME ZONE 'Asia/Riyadh')::date - 90
           AND ($3 = 'all' OR channel = $3)
         GROUP BY 1
       ),
       bookings AS (
         SELECT (events.occurred_at AT TIME ZONE 'Asia/Riyadh')::date AS day, COUNT(*)::int AS count
         FROM private.appointment_events events
         LEFT JOIN private.ai_runs runs ON runs.id = events.ai_run_id
         WHERE events.event_type = 'created'
           AND (events.occurred_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN $1::date AND $2::date
           AND (events.occurred_at AT TIME ZONE 'Asia/Riyadh')::date >= (now() AT TIME ZONE 'Asia/Riyadh')::date - 90
           AND ($3 = 'all' OR runs.channel = $3)
         GROUP BY 1
       ), historical AS (
         SELECT day, SUM(messages)::int AS messages, SUM(bookings)::int AS bookings
         FROM private.daily_usage_rollups
         WHERE day BETWEEN $1::date AND $2::date
           AND day < (now() AT TIME ZONE 'Asia/Riyadh')::date - 90
           AND provider = 'all' AND model = 'all' AND intent = 'all'
           AND ($3 = 'all' OR channel = $3)
         GROUP BY day
       )
       SELECT
         days.day::text,
         (COALESCE(messages.count, 0) + COALESCE(historical.messages, 0))::int AS messages,
         (COALESCE(bookings.count, 0) + COALESCE(historical.bookings, 0))::int AS bookings
       FROM days
       LEFT JOIN messages USING (day)
       LEFT JOIN bookings USING (day)
       LEFT JOIN historical USING (day)
       ORDER BY days.day`,
      values
    ),
    pool.query(
      `WITH channels(channel) AS (VALUES ('whatsapp'::text), ('instagram'::text), ('website'::text)),
       runs AS (
         SELECT * FROM private.ai_runs
         WHERE (started_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN $1::date AND $2::date
           AND (started_at AT TIME ZONE 'Asia/Riyadh')::date >= (now() AT TIME ZONE 'Asia/Riyadh')::date - 90
       ), bookings AS (
         SELECT runs.channel, COUNT(DISTINCT calls.ai_run_id)::int AS bookings
         FROM private.ai_tool_calls calls JOIN runs ON runs.id = calls.ai_run_id
         WHERE calls.tool_name = 'book_appointment' AND calls.status = 'succeeded'
         GROUP BY runs.channel
       ), costs AS (
         SELECT runs.channel,
                COALESCE(SUM(cost.actual_cost_microusd), 0)::bigint AS actual_cost_microusd,
                COALESCE(SUM(cost.billable_cost_microusd), 0)::bigint AS billable_cost_microusd
         FROM private.usage_cost_events cost JOIN runs ON runs.id = cost.ai_run_id
         GROUP BY runs.channel
       ), historical AS (
         SELECT channel,
                COALESCE(SUM(conversations), 0)::int AS conversations,
                COALESCE(SUM(bookings), 0)::int AS bookings,
                COALESCE(SUM(actual_cost_microusd), 0)::bigint AS actual_cost_microusd,
                COALESCE(SUM(billable_cost_microusd), 0)::bigint AS billable_cost_microusd
         FROM private.daily_usage_rollups
         WHERE day BETWEEN $1::date AND $2::date
           AND day < (now() AT TIME ZONE 'Asia/Riyadh')::date - 90
           AND provider = 'all' AND model = 'all' AND intent = 'all'
         GROUP BY channel
       )
       SELECT channels.channel,
              COUNT(DISTINCT runs.conversation_id)::int + COALESCE(historical.conversations, 0) AS conversations,
              COALESCE(bookings.bookings, 0)::int + COALESCE(historical.bookings, 0) AS bookings,
              COALESCE(costs.actual_cost_microusd, 0)::bigint + COALESCE(historical.actual_cost_microusd, 0) AS actual_cost_microusd,
              COALESCE(costs.billable_cost_microusd, 0)::bigint + COALESCE(historical.billable_cost_microusd, 0) AS billable_cost_microusd
       FROM channels
       LEFT JOIN runs USING (channel)
       LEFT JOIN bookings USING (channel)
       LEFT JOIN costs USING (channel)
       LEFT JOIN historical USING (channel)
       GROUP BY channels.channel, bookings.bookings, costs.actual_cost_microusd, costs.billable_cost_microusd,
                historical.conversations, historical.bookings, historical.actual_cost_microusd,
                historical.billable_cost_microusd
       ORDER BY channels.channel`,
      [range.from, range.to]
    ),
    pool.query(
      `SELECT COALESCE(intent, 'other') AS intent, COUNT(*)::int AS runs
       FROM private.ai_runs
       WHERE (started_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN $1::date AND $2::date
         AND ($3 = 'all' OR channel = $3)
       GROUP BY COALESCE(intent, 'other')
       ORDER BY runs DESC, intent`,
      values
    ),
    pool.query(
      `SELECT calls.tool_name,
              COUNT(*)::int AS calls
       FROM private.ai_tool_calls calls
       JOIN private.ai_runs runs ON runs.id = calls.ai_run_id
       WHERE (calls.started_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN $1::date AND $2::date
         AND ($3 = 'all' OR runs.channel = $3)
       GROUP BY calls.tool_name
       ORDER BY COUNT(*) DESC, calls.tool_name`,
      values
    ),
    pool.query(
      `SELECT doctors.department, COUNT(appointments.id)::int AS appointments
       FROM public.doctors doctors
       LEFT JOIN public.appointments appointments
         ON appointments.doctor_id = doctors.id
        AND (appointments.created_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN $1::date AND $2::date
        AND (
          $3 = 'all' OR EXISTS (
            SELECT 1
            FROM private.appointment_events events
            JOIN private.ai_runs runs ON runs.id = events.ai_run_id
            WHERE events.appointment_id = appointments.id AND runs.channel = $3
          )
        )
       GROUP BY doctors.department
       ORDER BY appointments DESC, doctors.department`,
      values
    ),
    pool.query(
      `SELECT
         (SELECT COUNT(*)::int FROM public.clinic_documents) AS knowledge_chunks,
         (SELECT MAX((metadata->>'last_updated')::timestamptz) FROM public.clinic_documents WHERE metadata ? 'last_updated') AS last_knowledge_ingestion,
         (SELECT COUNT(*)::int FROM private.ai_runs WHERE status = 'running' AND started_at < now() - interval '5 minutes') AS stuck_runs,
         (SELECT COUNT(*)::int FROM private.channel_messages WHERE status = 'failed' AND updated_at > now() - interval '24 hours') AS failed_messages_24h,
         pg_database_size(current_database())::bigint AS database_bytes`
    ),
  ]);
  const ai = aiResult.rows[0] ?? {};
  const appointments = appointmentResult.rows[0] ?? {};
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
