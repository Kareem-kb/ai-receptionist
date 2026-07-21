-- Persist appointment proposals between the proposal turn and a later explicit
-- confirmation. This table contains patient and scheduling data and is never
-- exposed to browser/API roles.

CREATE TABLE private.pending_appointment_actions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL
    REFERENCES private.conversations(id) ON DELETE CASCADE,
  channel_identity_id UUID NOT NULL
    REFERENCES private.channel_identities(id) ON DELETE CASCADE,
  customer_id UUID
    REFERENCES private.customers(id) ON DELETE CASCADE,
  proposed_ai_run_id UUID NOT NULL
    REFERENCES private.ai_runs(id) ON DELETE CASCADE,
  executed_ai_run_id UUID
    REFERENCES private.ai_runs(id) ON DELETE CASCADE,
  action_type TEXT NOT NULL
    CHECK (action_type IN ('book', 'cancel', 'reschedule')),
  payload JSONB NOT NULL
    CHECK (jsonb_typeof(payload) = 'object'),
  status TEXT NOT NULL DEFAULT 'proposed'
    CHECK (status IN ('proposed', 'consumed', 'expired')),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT pending_appointment_actions_expiry_check
    CHECK (expires_at > created_at),
  CONSTRAINT pending_appointment_actions_distinct_runs_check
    CHECK (
      executed_ai_run_id IS NULL
      OR executed_ai_run_id <> proposed_ai_run_id
    ),
  CONSTRAINT pending_appointment_actions_consumption_check
    CHECK (
      (
        status = 'consumed'
        AND consumed_at IS NOT NULL
        AND executed_ai_run_id IS NOT NULL
      )
      OR
      (
        status IN ('proposed', 'expired')
        AND consumed_at IS NULL
        AND executed_ai_run_id IS NULL
      )
    )
);

-- Supports the exact authorization lookup used when a patient confirms the
-- latest proposal in the same conversation and channel identity.
CREATE INDEX pending_appointment_actions_lookup_idx
ON private.pending_appointment_actions (
  conversation_id,
  channel_identity_id,
  customer_id,
  action_type,
  created_at DESC
)
WHERE status = 'proposed';

-- Supports expiry cleanup without scanning historical consumed actions.
CREATE INDEX pending_appointment_actions_expiry_idx
ON private.pending_appointment_actions (expires_at)
WHERE status = 'proposed';

-- PostgreSQL does not create indexes for referencing foreign-key columns.
CREATE INDEX pending_appointment_actions_identity_idx
ON private.pending_appointment_actions (channel_identity_id);

CREATE INDEX pending_appointment_actions_customer_idx
ON private.pending_appointment_actions (customer_id)
WHERE customer_id IS NOT NULL;

CREATE INDEX pending_appointment_actions_proposed_run_idx
ON private.pending_appointment_actions (proposed_ai_run_id);

CREATE INDEX pending_appointment_actions_executed_run_idx
ON private.pending_appointment_actions (executed_ai_run_id)
WHERE executed_ai_run_id IS NOT NULL;

ALTER TABLE private.pending_appointment_actions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.pending_appointment_actions
FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE private.pending_appointment_actions IS
  'Server-only, expiring appointment mutations awaiting explicit confirmation on a later AI run.';
