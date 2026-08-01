-- Foundational WhatsApp engagement state. Messaging follows automation core
-- in 50_automation.sql to resolve the conversation/run/message dependency.

CREATE TABLE engagement.customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name TEXT,
  whatsapp_id_hash TEXT UNIQUE,
  whatsapp_id_ciphertext TEXT,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (whatsapp_id_hash IS NULL) = (whatsapp_id_ciphertext IS NULL)
  )
);

CREATE TABLE engagement.verification_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL
    REFERENCES engagement.customers(id) ON DELETE CASCADE,
  destination_hash TEXT NOT NULL,
  destination_ciphertext TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'verified', 'expired', 'locked', 'failed')),
  attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  send_count SMALLINT NOT NULL DEFAULT 1 CHECK (send_count BETWEEN 1 AND 3),
  expires_at TIMESTAMPTZ NOT NULL,
  last_sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE engagement.conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL
    REFERENCES engagement.customers(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'resolved', 'failed', 'expired')),
  primary_intent TEXT,
  customer_language TEXT,
  resolution_status TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ
);

CREATE TABLE engagement.webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_event_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processed', 'failed')),
  payload JSONB NOT NULL DEFAULT '{}'
    CHECK (jsonb_typeof(payload) = 'object'),
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX verification_challenges_customer_idx
  ON engagement.verification_challenges (customer_id, created_at DESC);
CREATE INDEX conversations_customer_idx
  ON engagement.conversations (customer_id);
CREATE INDEX conversations_activity_idx
  ON engagement.conversations (last_activity_at);

CREATE TRIGGER trg_customers_updated_at
  BEFORE UPDATE ON engagement.customers
  FOR EACH ROW EXECUTE FUNCTION business.set_updated_at();
CREATE TRIGGER trg_webhook_events_updated_at
  BEFORE UPDATE ON engagement.webhook_events
  FOR EACH ROW EXECUTE FUNCTION business.set_updated_at();
