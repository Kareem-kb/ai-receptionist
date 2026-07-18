-- Follow-up for installations where 009 was applied before advisor-driven indexes
-- and the model dimension were added to daily rollups.
BEGIN;

ALTER TABLE private.daily_usage_rollups ADD COLUMN IF NOT EXISTS model TEXT NOT NULL DEFAULT 'all';
ALTER TABLE private.daily_usage_rollups DROP CONSTRAINT IF EXISTS daily_usage_rollups_pkey;
ALTER TABLE private.daily_usage_rollups
  ADD CONSTRAINT daily_usage_rollups_pkey PRIMARY KEY (day, channel, provider, model, intent);

CREATE INDEX IF NOT EXISTS ai_tool_calls_appointment_idx ON private.ai_tool_calls (appointment_id) WHERE appointment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS channel_messages_ai_run_idx ON private.channel_messages (ai_run_id) WHERE ai_run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS channel_messages_identity_idx ON private.channel_messages (channel_identity_id) WHERE channel_identity_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS channel_messages_appointment_idx ON private.channel_messages (appointment_id) WHERE appointment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS appointment_events_related_idx ON private.appointment_events (related_appointment_id) WHERE related_appointment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS appointment_events_ai_run_idx ON private.appointment_events (ai_run_id) WHERE ai_run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS usage_cost_events_ai_run_idx ON private.usage_cost_events (ai_run_id) WHERE ai_run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS usage_cost_events_channel_message_idx ON private.usage_cost_events (channel_message_id) WHERE channel_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS appointments_replacement_idx ON public.appointments (replaced_by_appointment_id) WHERE replaced_by_appointment_id IS NOT NULL;

COMMIT;
