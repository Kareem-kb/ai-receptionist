-- Forward-only multichannel identity, AI observability, cost, and security migration.
-- This migration is safe to apply to the existing clinic database and does not
-- replay the destructive appointments refactor in 003_refactor_appointments.sql.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
ALTER EXTENSION vector SET SCHEMA extensions;

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA private REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA private REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA private REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS private.customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS private.channel_identities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID REFERENCES private.customers(id) ON DELETE SET NULL,
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'instagram', 'website')),
  channel_account_id TEXT NOT NULL DEFAULT 'default',
  external_id_hash TEXT NOT NULL,
  external_id_ciphertext TEXT NOT NULL,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (channel, channel_account_id, external_id_hash)
);

CREATE TABLE IF NOT EXISTS private.identity_verification_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_identity_id UUID NOT NULL REFERENCES private.channel_identities(id) ON DELETE CASCADE,
  destination_hash TEXT NOT NULL,
  destination_ciphertext TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'expired', 'locked', 'failed')),
  attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  send_count SMALLINT NOT NULL DEFAULT 1 CHECK (send_count BETWEEN 1 AND 3),
  expires_at TIMESTAMPTZ NOT NULL,
  last_sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS private.conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_identity_id UUID NOT NULL REFERENCES private.channel_identities(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'instagram', 'website')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'failed', 'expired')),
  primary_intent TEXT,
  detected_language TEXT CHECK (detected_language IS NULL OR detected_language IN ('en', 'ar', 'unknown')),
  resolution_status TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS private.ai_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES private.conversations(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'instagram', 'website')),
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'succeeded', 'failed', 'no_reply')),
  intent TEXT,
  resolution TEXT,
  prompt_version TEXT NOT NULL,
  agent_version TEXT NOT NULL,
  input_message_count INTEGER NOT NULL DEFAULT 1 CHECK (input_message_count > 0),
  model_usage JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(model_usage) = 'object'),
  error_code TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  latency_ms INTEGER CHECK (latency_ms IS NULL OR latency_ms >= 0)
);

CREATE TABLE IF NOT EXISTS private.ai_tool_calls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ai_run_id UUID NOT NULL REFERENCES private.ai_runs(id) ON DELETE CASCADE,
  provider_tool_call_id TEXT,
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  tool_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'succeeded', 'failed')),
  outcome_code TEXT,
  appointment_id UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
  safe_metadata JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(safe_metadata) = 'object'),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  latency_ms INTEGER CHECK (latency_ms IS NULL OR latency_ms >= 0),
  UNIQUE (ai_run_id, provider_tool_call_id)
);

CREATE TABLE IF NOT EXISTS private.channel_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID REFERENCES private.conversations(id) ON DELETE SET NULL,
  ai_run_id UUID REFERENCES private.ai_runs(id) ON DELETE SET NULL,
  channel_identity_id UUID REFERENCES private.channel_identities(id) ON DELETE SET NULL,
  appointment_id UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'instagram', 'website')),
  direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  purpose TEXT NOT NULL CHECK (purpose IN ('customer_message', 'assistant_reply', 'reminder', 'verification', 'fallback', 'status')),
  provider_message_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('received', 'processing', 'processed', 'sent', 'delivered', 'read', 'failed', 'skipped')),
  failure_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  delivered_at TIMESTAMPTZ,
  read_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS channel_messages_provider_id_idx
  ON private.channel_messages (channel, provider_message_id)
  WHERE provider_message_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS private.appointment_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id UUID NOT NULL REFERENCES public.appointments(id) ON DELETE RESTRICT,
  related_appointment_id UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
  ai_run_id UUID REFERENCES private.ai_runs(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('created', 'cancelled', 'rescheduled', 'completed', 'no_show', 'updated')),
  from_status TEXT,
  to_status TEXT,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('ai', 'staff', 'patient', 'system')),
  actor_user_id UUID,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS private.usage_cost_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ai_run_id UUID REFERENCES private.ai_runs(id) ON DELETE SET NULL,
  channel_message_id UUID REFERENCES private.channel_messages(id) ON DELETE SET NULL,
  provider TEXT NOT NULL,
  service TEXT NOT NULL,
  pricing_version TEXT NOT NULL,
  quantity NUMERIC(20, 6) NOT NULL CHECK (quantity >= 0),
  unit TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  actual_cost_microusd BIGINT NOT NULL CHECK (actual_cost_microusd >= 0),
  markup_bps INTEGER NOT NULL DEFAULT 1500 CHECK (markup_bps BETWEEN 0 AND 10000),
  billable_cost_microusd BIGINT GENERATED ALWAYS AS (
    (actual_cost_microusd * (10000 + markup_bps) + 9999) / 10000
  ) STORED,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS private.daily_usage_rollups (
  day DATE NOT NULL,
  channel TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'all',
  model TEXT NOT NULL DEFAULT 'all',
  intent TEXT NOT NULL DEFAULT 'all',
  conversations INTEGER NOT NULL DEFAULT 0,
  messages INTEGER NOT NULL DEFAULT 0,
  runs INTEGER NOT NULL DEFAULT 0,
  successful_runs INTEGER NOT NULL DEFAULT 0,
  bookings INTEGER NOT NULL DEFAULT 0,
  input_tokens BIGINT NOT NULL DEFAULT 0,
  output_tokens BIGINT NOT NULL DEFAULT 0,
  actual_cost_microusd BIGINT NOT NULL DEFAULT 0,
  billable_cost_microusd BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (day, channel, provider, model, intent)
);

ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS customer_id UUID REFERENCES private.customers(id) ON DELETE RESTRICT;
ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS replaced_by_appointment_id UUID REFERENCES public.appointments(id) ON DELETE SET NULL;

ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS appointments_source_check;
ALTER TABLE public.appointments ADD CONSTRAINT appointments_source_check CHECK (source IN ('ai', 'staff', 'unknown'));

ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS appointments_status_check;
ALTER TABLE public.appointments ADD CONSTRAINT appointments_status_check
  CHECK (status IN ('scheduled', 'cancelled', 'rescheduled', 'completed', 'no_show'));

UPDATE public.appointments SET reminder_sent = false WHERE reminder_sent IS NULL;
ALTER TABLE public.appointments ALTER COLUMN reminder_sent SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.appointments WHERE doctor_id IS NULL) THEN
    ALTER TABLE public.appointments ALTER COLUMN doctor_id SET NOT NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.appointments WHERE end_time IS NULL) THEN
    ALTER TABLE public.appointments ALTER COLUMN end_time SET NOT NULL;
  END IF;
END
$$;

ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS appointments_doctor_id_fkey;
ALTER TABLE public.appointments ADD CONSTRAINT appointments_doctor_id_fkey
  FOREIGN KEY (doctor_id) REFERENCES public.doctors(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS appointments_status_start_time_idx ON public.appointments (status, start_time);
CREATE INDEX IF NOT EXISTS appointments_created_at_idx ON public.appointments (created_at DESC);
CREATE INDEX IF NOT EXISTS appointments_patient_phone_created_at_idx ON public.appointments (patient_phone, created_at DESC);
CREATE INDEX IF NOT EXISTS appointments_customer_created_at_idx ON public.appointments (customer_id, created_at DESC) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS processed_webhooks_status_updated_at_idx ON public.processed_webhooks (status, updated_at);
CREATE INDEX IF NOT EXISTS channel_identities_customer_idx ON private.channel_identities (customer_id, last_seen_at DESC);
CREATE INDEX IF NOT EXISTS verification_identity_created_idx ON private.identity_verification_challenges (channel_identity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS conversations_identity_activity_idx ON private.conversations (channel_identity_id, last_activity_at DESC);
CREATE INDEX IF NOT EXISTS conversations_channel_activity_idx ON private.conversations (channel, last_activity_at DESC);
CREATE INDEX IF NOT EXISTS ai_runs_conversation_started_idx ON private.ai_runs (conversation_id, started_at DESC);
CREATE INDEX IF NOT EXISTS ai_runs_channel_started_idx ON private.ai_runs (channel, started_at DESC);
CREATE INDEX IF NOT EXISTS ai_tool_calls_name_started_idx ON private.ai_tool_calls (tool_name, started_at DESC);
CREATE INDEX IF NOT EXISTS ai_tool_calls_appointment_idx ON private.ai_tool_calls (appointment_id) WHERE appointment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS channel_messages_conversation_created_idx ON private.channel_messages (conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS channel_messages_channel_created_idx ON private.channel_messages (channel, created_at DESC);
CREATE INDEX IF NOT EXISTS channel_messages_status_updated_idx ON private.channel_messages (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS channel_messages_ai_run_idx ON private.channel_messages (ai_run_id) WHERE ai_run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS channel_messages_identity_idx ON private.channel_messages (channel_identity_id) WHERE channel_identity_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS channel_messages_appointment_idx ON private.channel_messages (appointment_id) WHERE appointment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS appointment_events_appointment_occurred_idx ON private.appointment_events (appointment_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS appointment_events_related_idx ON private.appointment_events (related_appointment_id) WHERE related_appointment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS appointment_events_ai_run_idx ON private.appointment_events (ai_run_id) WHERE ai_run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS usage_cost_events_occurred_idx ON private.usage_cost_events (occurred_at DESC, provider);
CREATE INDEX IF NOT EXISTS usage_cost_events_ai_run_idx ON private.usage_cost_events (ai_run_id) WHERE ai_run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS usage_cost_events_channel_message_idx ON private.usage_cost_events (channel_message_id) WHERE channel_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS appointments_replacement_idx ON public.appointments (replaced_by_appointment_id) WHERE replaced_by_appointment_id IS NOT NULL;

CREATE OR REPLACE FUNCTION private.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_appointments_updated_at ON public.appointments;
CREATE TRIGGER trg_appointments_updated_at
BEFORE UPDATE ON public.appointments
FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

DROP TRIGGER IF EXISTS trg_channel_messages_updated_at ON private.channel_messages;
CREATE TRIGGER trg_channel_messages_updated_at
BEFORE UPDATE ON private.channel_messages
FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE OR REPLACE FUNCTION private.capture_appointment_event()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
  actor TEXT := COALESCE(NULLIF(current_setting('app.actor_type', true), ''), 'system');
  actor_user UUID := NULLIF(current_setting('app.actor_user_id', true), '')::uuid;
  run_id UUID := NULLIF(current_setting('app.ai_run_id', true), '')::uuid;
  related_id UUID := NULLIF(current_setting('app.related_appointment_id', true), '')::uuid;
  kind TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    kind := 'created';
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    kind := CASE NEW.status
      WHEN 'cancelled' THEN 'cancelled'
      WHEN 'rescheduled' THEN 'rescheduled'
      WHEN 'completed' THEN 'completed'
      WHEN 'no_show' THEN 'no_show'
      ELSE 'updated'
    END;
  ELSE
    RETURN NEW;
  END IF;

  INSERT INTO private.appointment_events (
    appointment_id, related_appointment_id, ai_run_id, event_type,
    from_status, to_status, actor_type, actor_user_id
  ) VALUES (
    NEW.id,
    COALESCE(related_id, NEW.replaced_by_appointment_id),
    run_id,
    kind,
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.status END,
    NEW.status,
    CASE WHEN actor IN ('ai', 'staff', 'patient', 'system') THEN actor ELSE 'system' END,
    actor_user
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_capture_appointment_event ON public.appointments;
CREATE TRIGGER trg_capture_appointment_event
AFTER INSERT OR UPDATE OF status ON public.appointments
FOR EACH ROW EXECUTE FUNCTION private.capture_appointment_event();

ALTER TABLE public.processed_webhooks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.processed_webhooks FROM anon, authenticated;
REVOKE ALL ON TABLE public.clinic_documents, public.doctors, public.appointments,
  public.checkpoint_migrations, public.checkpoints, public.checkpoint_blobs,
  public.checkpoint_writes FROM anon, authenticated;
ALTER TABLE public.processed_webhooks DROP CONSTRAINT IF EXISTS processed_webhooks_status_check;
ALTER TABLE public.processed_webhooks ADD CONSTRAINT processed_webhooks_status_check
  CHECK (status IN ('pending', 'processed', 'failed'));
ALTER TABLE public.processed_webhooks ALTER COLUMN status SET NOT NULL;
ALTER TABLE public.processed_webhooks ALTER COLUMN created_at SET NOT NULL;
ALTER TABLE public.processed_webhooks ALTER COLUMN updated_at SET NOT NULL;

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'customers', 'channel_identities', 'identity_verification_challenges',
    'conversations', 'ai_runs', 'ai_tool_calls', 'channel_messages',
    'appointment_events', 'usage_cost_events', 'daily_usage_rollups'
  ]
  LOOP
    EXECUTE format('ALTER TABLE private.%I ENABLE ROW LEVEL SECURITY', table_name);
  END LOOP;
END
$$;

ALTER FUNCTION public.enforce_appointment_rules() SET search_path = pg_catalog, public;
REVOKE EXECUTE ON FUNCTION public.enforce_appointment_rules() FROM PUBLIC, anon, authenticated;
DROP FUNCTION IF EXISTS public.enforce_slot_rules();

COMMIT;
