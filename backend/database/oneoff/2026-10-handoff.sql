-- One-off deployment of the human handoff schema for databases that already
-- contain the domain schema. provision.sh skips those databases, so this
-- script applies the same objects as schemas/60_handoff.sql plus the
-- engagement.messages purpose CHECK edit from schemas/50_automation.sql.
--
-- Fresh installs never need this file: provisioning the schemas already
-- produces this exact end state.
--
-- Run once per database, as one transaction:
--   docker exec -i ai-receptionist-db psql -U postgres -d ai_receptionist -v ON_ERROR_STOP=1 \
--     -f - < backend/database/oneoff/2026-10-handoff.sql
--
-- The script fails loudly and applies nothing if the handoffs table already
-- exists. That is the safe direction for a one-off: re-running it can never
-- half-apply.

BEGIN;

CREATE TABLE engagement.handoffs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL
    REFERENCES engagement.conversations(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL
    REFERENCES engagement.customers(id) ON DELETE RESTRICT,
  channel TEXT NOT NULL
    CHECK (channel IN ('whatsapp', 'instagram', 'website')),
  source_message_id UUID
    REFERENCES engagement.messages(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'claimed', 'active', 'closed')),
  assigned_person_id UUID
    REFERENCES business.people(id) ON DELETE SET NULL,
  claimed_at TIMESTAMPTZ,
  first_agent_reply_at TIMESTAMPTZ,
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ,
  close_reason TEXT CHECK (
    close_reason IN (
      'agent_ended', 'inactivity_timeout', 'no_agent', 'conversation_expired'
    )
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- queued: nobody owns it yet. claimed/active: a person owns it and has
  -- claimed it. closed: it ended with a reason. Anything else is unwritable.
  CHECK (
    (status = 'queued'
      AND assigned_person_id IS NULL
      AND claimed_at IS NULL
      AND close_reason IS NULL)
    OR (status IN ('claimed', 'active')
      AND assigned_person_id IS NOT NULL
      AND claimed_at IS NOT NULL
      AND close_reason IS NULL)
    OR (status = 'closed'
      AND closed_at IS NOT NULL
      AND close_reason IS NOT NULL)
  )
);

-- Serves two purposes: the storage-level guarantee that a conversation has at
-- most one open handoff (same philosophy as the booking overlap exclusion),
-- and the hot-path lookup the AI gate uses to check whether a conversation is
-- in human mode.
CREATE UNIQUE INDEX handoffs_one_open_per_conversation_idx
  ON engagement.handoffs (conversation_id)
  WHERE status IN ('queued', 'claimed', 'active');

-- Queue listing, oldest request first.
CREATE INDEX handoffs_queue_idx
  ON engagement.handoffs (created_at, id)
  WHERE status = 'queued';

-- Agent workload: the chats I own, most recently active first.
CREATE INDEX handoffs_assignee_idx
  ON engagement.handoffs (assigned_person_id, last_activity_at)
  WHERE status IN ('claimed', 'active');

-- Retention cleanup of closed handoffs.
CREATE INDEX handoffs_retention_idx
  ON engagement.handoffs (closed_at, id)
  WHERE status = 'closed' AND closed_at IS NOT NULL;

-- Foreign-key support indexes, mirroring schemas/60_handoff.sql.
CREATE INDEX handoffs_customer_idx
  ON engagement.handoffs (customer_id);
CREATE INDEX handoffs_source_message_idx
  ON engagement.handoffs (source_message_id)
  WHERE source_message_id IS NOT NULL;

CREATE TRIGGER trg_handoffs_updated_at
  BEFORE UPDATE ON engagement.handoffs
  FOR EACH ROW EXECUTE FUNCTION business.set_updated_at();

CREATE TRIGGER trg_handoffs_audit
  AFTER INSERT OR UPDATE OR DELETE ON engagement.handoffs
  FOR EACH ROW EXECUTE FUNCTION business.audit_row_change('engagement.handoffs');

-- Widen the message purpose list. The old constraint is looked up by its
-- definition instead of by an assumed name: if the live name differed, a
-- name-based DROP would silently no-op, the narrower old CHECK would stay in
-- force next to the new one, and inserts with the new purposes would fail
-- with a confusing error.
DO $$
DECLARE
  matching_constraints TEXT[];
BEGIN
  SELECT array_agg(conname)
    INTO matching_constraints
    FROM pg_constraint
   WHERE conrelid = 'engagement.messages'::regclass
     AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%purpose%';
  IF cardinality(matching_constraints) IS NULL
    OR cardinality(matching_constraints) <> 1
  THEN
    RAISE EXCEPTION
      'Expected exactly one purpose CHECK constraint on engagement.messages, found %.',
      coalesce(cardinality(matching_constraints), 0);
  END IF;
  EXECUTE format(
    'ALTER TABLE engagement.messages DROP CONSTRAINT %I',
    matching_constraints[1]
  );
END $$;

ALTER TABLE engagement.messages
  ADD CONSTRAINT messages_purpose_check CHECK (purpose IN (
    'customer_message', 'assistant_reply', 'reminder',
    'verification', 'fallback', 'status', 'review_request',
    'human_agent_reply', 'handoff_notice'
  ));

-- Row-level security parity with schemas/90_security.sql: every domain table
-- carries RLS. The backend connects as the owner, which bypasses it, so this
-- is a posture guarantee rather than a behavior change.
ALTER TABLE engagement.handoffs ENABLE ROW LEVEL SECURITY;

COMMIT;
