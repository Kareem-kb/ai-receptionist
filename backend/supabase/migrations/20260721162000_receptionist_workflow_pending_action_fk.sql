-- Link workflow context to the independently introduced pending-action table.
-- Clear any legacy orphan first so validating the new constraint is safe.

UPDATE private.receptionist_workflows AS workflow
SET pending_action_id = NULL,
    updated_at = now()
WHERE workflow.pending_action_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM private.pending_appointment_actions AS pending
    WHERE pending.id = workflow.pending_action_id
  );

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'private.receptionist_workflows'::regclass
      AND conname = 'receptionist_workflows_pending_action_id_fkey'
  ) THEN
    ALTER TABLE private.receptionist_workflows
      ADD CONSTRAINT receptionist_workflows_pending_action_id_fkey
      FOREIGN KEY (pending_action_id)
      REFERENCES private.pending_appointment_actions(id)
      ON DELETE SET NULL
      NOT VALID;
  END IF;
END
$$;

ALTER TABLE private.receptionist_workflows
  VALIDATE CONSTRAINT receptionist_workflows_pending_action_id_fkey;

CREATE INDEX IF NOT EXISTS receptionist_workflows_pending_action_idx
  ON private.receptionist_workflows (pending_action_id)
  WHERE pending_action_id IS NOT NULL;
