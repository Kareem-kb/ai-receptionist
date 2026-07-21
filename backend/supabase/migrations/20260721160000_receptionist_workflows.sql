-- Persist short-lived receptionist context so deterministic follow-up questions
-- can reuse the exact catalog service selected on the preceding turn.

CREATE TABLE IF NOT EXISTS private.receptionist_workflows (
  conversation_id UUID PRIMARY KEY
    REFERENCES private.conversations(id) ON DELETE CASCADE,
  channel_identity_id UUID NOT NULL
    REFERENCES private.channel_identities(id) ON DELETE CASCADE,
  selected_service_id UUID
    REFERENCES private.catalog_services(id) ON DELETE SET NULL,
  eligible_doctor_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
  selected_slot JSONB CHECK (
    selected_slot IS NULL OR jsonb_typeof(selected_slot) = 'object'
  ),
  -- Appointment-action persistence is introduced independently; retaining the
  -- identifier as UUID keeps this workflow migration safe in either order.
  pending_action_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS receptionist_workflows_identity_updated_idx
  ON private.receptionist_workflows (channel_identity_id, updated_at DESC);

ALTER TABLE private.receptionist_workflows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.receptionist_workflows FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE private.receptionist_workflows IS
  'Server-only, conversation-scoped state used for deterministic receptionist follow-ups.';
