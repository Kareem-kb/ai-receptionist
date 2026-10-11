-- Human handoff state. A patient can ask for a human, the AI pauses for that
-- conversation, and dashboard staff claim, answer, and close the handoff.
-- Depends on engagement.conversations and engagement.messages (defined in
-- 50_automation.sql) and on business.people (10_business.sql), so this file
-- must stay after 50_automation.sql in config.toml's schema_paths.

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

-- Foreign-key support indexes: the database acceptance test requires a
-- leading-column index for every foreign key. conversation_id is covered by
-- the partial unique index above and assigned_person_id by the assignee
-- index, so only these two need their own.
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
