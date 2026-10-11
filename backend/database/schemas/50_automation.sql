-- Automation state plus messaging objects that depend on automation.ai_runs.

CREATE TABLE automation.ai_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID
    REFERENCES engagement.conversations(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'running'
    CHECK (
      status IN ('running', 'succeeded', 'failed', 'cancelled', 'no_reply')
    ),
  model_name TEXT,
  input_payload JSONB CHECK (
    input_payload IS NULL OR jsonb_typeof(input_payload) = 'object'
  ),
  output_payload JSONB CHECK (
    output_payload IS NULL OR jsonb_typeof(output_payload) = 'object'
  ),
  tool_calls JSONB CHECK (
    tool_calls IS NULL OR jsonb_typeof(tool_calls) IN ('array', 'object')
  ),
  input_tokens INTEGER CHECK (input_tokens IS NULL OR input_tokens >= 0),
  output_tokens INTEGER CHECK (output_tokens IS NULL OR output_tokens >= 0),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  CHECK (
    (status = 'running' AND completed_at IS NULL)
    OR (status <> 'running' AND completed_at IS NOT NULL)
  )
);

CREATE TABLE engagement.messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID
    REFERENCES engagement.conversations(id) ON DELETE SET NULL,
  ai_run_id UUID REFERENCES automation.ai_runs(id) ON DELETE SET NULL,
  booking_id UUID REFERENCES scheduling.bookings(id) ON DELETE SET NULL,
  direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  purpose TEXT NOT NULL CHECK (
    purpose IN (
      'customer_message', 'assistant_reply', 'reminder',
      'verification', 'fallback', 'status', 'review_request',
      'human_agent_reply', 'handoff_notice'
    )
  ),
  provider_message_id TEXT UNIQUE,
  status TEXT NOT NULL CHECK (
    status IN (
      'received', 'processing', 'processed', 'sent',
      'delivered', 'read', 'failed', 'skipped'
    )
  ),
  content_text TEXT,
  provider_payload JSONB CHECK (
    provider_payload IS NULL OR jsonb_typeof(provider_payload) = 'object'
  ),
  failure_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  delivered_at TIMESTAMPTZ,
  read_at TIMESTAMPTZ
);

CREATE TABLE automation.service_request_sets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL
    REFERENCES engagement.conversations(id) ON DELETE CASCADE,
  source_message_id UUID
    REFERENCES engagement.messages(id) ON DELETE SET NULL,
  customer_language TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'completed', 'expired')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ,
  CHECK (expires_at > created_at),
  CHECK (
    (status = 'active' AND completed_at IS NULL)
    OR (status IN ('completed', 'expired') AND completed_at IS NOT NULL)
  )
);

CREATE TABLE automation.service_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_set_id UUID NOT NULL
    REFERENCES automation.service_request_sets(id) ON DELETE CASCADE,
  ordinal SMALLINT NOT NULL CHECK (ordinal > 0),
  mention_text TEXT NOT NULL CHECK (char_length(btrim(mention_text)) > 0),
  match_status TEXT NOT NULL CHECK (
    match_status IN ('unresolved', 'resolved', 'needs_clarification', 'not_found')
  ),
  selected_service_id UUID
    REFERENCES catalog.services(id) ON DELETE SET NULL,
  selected_at TIMESTAMPTZ,
  UNIQUE (request_set_id, ordinal),
  CHECK (
    (
      match_status = 'resolved'
      AND selected_service_id IS NOT NULL
      AND selected_at IS NOT NULL
    )
    OR (
      match_status <> 'resolved'
      AND selected_service_id IS NULL
      AND selected_at IS NULL
    )
  )
);

CREATE TABLE engagement.notification_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL
    REFERENCES scheduling.bookings(id) ON DELETE CASCADE,
  message_id UUID REFERENCES engagement.messages(id) ON DELETE SET NULL,
  job_type TEXT NOT NULL CHECK (job_type IN ('reminder', 'review_request')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'attempted', 'sent', 'failed', 'cancelled')),
  scheduled_for TIMESTAMPTZ NOT NULL,
  attempted_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  failure_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (booking_id, job_type, scheduled_for),
  CHECK (
    (status IN ('pending', 'cancelled') AND attempted_at IS NULL)
    OR (status IN ('attempted', 'sent', 'failed') AND attempted_at IS NOT NULL)
  ),
  CHECK (sent_at IS NULL OR status = 'sent')
);

ALTER TABLE scheduling.bookings
  ADD CONSTRAINT bookings_customer_id_fkey
  FOREIGN KEY (customer_id)
  REFERENCES engagement.customers(id)
  ON DELETE SET NULL;

CREATE INDEX messages_conversation_created_idx
  ON engagement.messages (conversation_id, created_at);
CREATE INDEX messages_ai_run_idx
  ON engagement.messages (ai_run_id)
  WHERE ai_run_id IS NOT NULL;
CREATE INDEX messages_booking_idx
  ON engagement.messages (booking_id)
  WHERE booking_id IS NOT NULL;
CREATE INDEX messages_retention_idx
  ON engagement.messages (created_at, id);
CREATE INDEX notification_jobs_due_idx
  ON engagement.notification_jobs (scheduled_for, id)
  WHERE status = 'pending';
CREATE INDEX notification_jobs_message_idx
  ON engagement.notification_jobs (message_id)
  WHERE message_id IS NOT NULL;

CREATE INDEX request_sets_conversation_created_idx
  ON automation.service_request_sets (conversation_id, created_at DESC);
CREATE INDEX request_sets_source_message_idx
  ON automation.service_request_sets (source_message_id)
  WHERE source_message_id IS NOT NULL;
CREATE INDEX request_sets_retention_idx
  ON automation.service_request_sets (completed_at, id)
  WHERE status IN ('completed', 'expired')
    AND completed_at IS NOT NULL;
CREATE INDEX service_requests_selected_service_idx
  ON automation.service_requests (selected_service_id)
  WHERE selected_service_id IS NOT NULL;
CREATE INDEX ai_runs_conversation_idx
  ON automation.ai_runs (conversation_id)
  WHERE conversation_id IS NOT NULL;
CREATE INDEX ai_runs_running_idx
  ON automation.ai_runs (started_at, id)
  WHERE status = 'running';
CREATE INDEX ai_runs_retention_idx
  ON automation.ai_runs (completed_at, id)
  WHERE status IN ('succeeded', 'failed', 'cancelled', 'no_reply')
    AND completed_at IS NOT NULL;

CREATE OR REPLACE FUNCTION automation.set_request_set_completion()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF NEW.status IN ('completed', 'expired') THEN
    NEW.completed_at := COALESCE(NEW.completed_at, now());
  ELSE
    NEW.completed_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION automation.set_ai_run_completion()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF NEW.status = 'running' THEN
    NEW.completed_at := NULL;
  ELSE
    NEW.completed_at := COALESCE(NEW.completed_at, now());
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_request_set_completion
  BEFORE INSERT OR UPDATE OF status, completed_at
  ON automation.service_request_sets
  FOR EACH ROW EXECUTE FUNCTION automation.set_request_set_completion();

CREATE TRIGGER trg_ai_run_completion
  BEFORE INSERT OR UPDATE OF status, completed_at
  ON automation.ai_runs
  FOR EACH ROW EXECUTE FUNCTION automation.set_ai_run_completion();

CREATE OR REPLACE FUNCTION engagement.claim_due_notification_jobs(
  claim_job_type TEXT,
  claim_time TIMESTAMPTZ DEFAULT now(),
  claim_limit INTEGER DEFAULT 100
)
RETURNS SETOF engagement.notification_jobs
LANGUAGE sql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
  WITH candidates AS (
    SELECT id
    FROM engagement.notification_jobs
    WHERE job_type = claim_job_type
      AND status = 'pending'
      AND scheduled_for <= claim_time
    ORDER BY scheduled_for, id
    LIMIT greatest(least(claim_limit, 1000), 1)
    FOR UPDATE SKIP LOCKED
  )
  UPDATE engagement.notification_jobs AS job
  SET status = 'attempted',
      attempted_at = claim_time,
      updated_at = claim_time
  FROM candidates
  WHERE job.id = candidates.id
  RETURNING job.*;
$$;

CREATE OR REPLACE FUNCTION engagement.whatsapp_message_retention_candidates(
  evaluation_time TIMESTAMPTZ DEFAULT now(),
  result_limit INTEGER DEFAULT 500
)
RETURNS TABLE (message_id UUID, created_at TIMESTAMPTZ)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
  SELECT message.id, message.created_at
  FROM engagement.messages AS message
  WHERE message.created_at < evaluation_time - INTERVAL '4 months'
  ORDER BY message.created_at, message.id
  LIMIT greatest(least(result_limit, 5000), 1);
$$;

CREATE OR REPLACE FUNCTION automation.delete_expired_operational_data(
  evaluation_time TIMESTAMPTZ DEFAULT now(),
  batch_limit INTEGER DEFAULT 500
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
DECLARE
  deleted_request_sets INTEGER := 0;
  deleted_ai_runs INTEGER := 0;
  cutoff TIMESTAMPTZ := evaluation_time - INTERVAL '1 year';
BEGIN
  WITH candidates AS (
    SELECT id
    FROM automation.service_request_sets
    WHERE status IN ('completed', 'expired')
      AND completed_at < cutoff
    ORDER BY completed_at, id
    LIMIT greatest(least(batch_limit, 5000), 1)
    FOR UPDATE SKIP LOCKED
  )
  DELETE FROM automation.service_request_sets AS request_set
  USING candidates
  WHERE request_set.id = candidates.id;
  GET DIAGNOSTICS deleted_request_sets = ROW_COUNT;

  WITH candidates AS (
    SELECT id
    FROM automation.ai_runs
    WHERE status IN ('succeeded', 'failed', 'cancelled', 'no_reply')
      AND completed_at < cutoff
    ORDER BY completed_at, id
    LIMIT greatest(least(batch_limit, 5000), 1)
    FOR UPDATE SKIP LOCKED
  )
  DELETE FROM automation.ai_runs AS run
  USING candidates
  WHERE run.id = candidates.id;
  GET DIAGNOSTICS deleted_ai_runs = ROW_COUNT;

  INSERT INTO business.audit_events (
    entity_type,
    record_id,
    action,
    new_values
  ) VALUES (
    'retention.cleanup',
    evaluation_time::TEXT,
    'delete_expired_operational_data',
    jsonb_build_object(
      'cutoff', cutoff,
      'deleted_request_sets', deleted_request_sets,
      'deleted_ai_runs', deleted_ai_runs
    )
  );

  RETURN jsonb_build_object(
    'cutoff', cutoff,
    'deleted_request_sets', deleted_request_sets,
    'deleted_ai_runs', deleted_ai_runs
  );
END;
$$;

CREATE TRIGGER trg_messages_updated_at
  BEFORE UPDATE ON engagement.messages
  FOR EACH ROW EXECUTE FUNCTION business.set_updated_at();
CREATE TRIGGER trg_notification_jobs_updated_at
  BEFORE UPDATE ON engagement.notification_jobs
  FOR EACH ROW EXECUTE FUNCTION business.set_updated_at();

CREATE OR REPLACE FUNCTION engagement.sync_booking_notification_jobs()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status = 'confirmed' THEN
    INSERT INTO engagement.notification_jobs (
      booking_id,
      job_type,
      scheduled_for
    ) VALUES (
      NEW.id,
      'reminder',
      greatest(now(), NEW.starts_at - INTERVAL '12 hours')
    )
    ON CONFLICT (booking_id, job_type, scheduled_for) DO NOTHING;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'confirmed'
      AND (
        NEW.status <> 'confirmed'
        OR NEW.starts_at IS DISTINCT FROM OLD.starts_at
      )
    THEN
      UPDATE engagement.notification_jobs
      SET status = 'cancelled',
          updated_at = now()
      WHERE booking_id = NEW.id
        AND job_type = 'reminder'
        AND status = 'pending';
    END IF;

    IF NEW.status = 'confirmed'
      AND (
        OLD.status <> 'confirmed'
        OR NEW.starts_at IS DISTINCT FROM OLD.starts_at
      )
    THEN
      INSERT INTO engagement.notification_jobs (
        booking_id,
        job_type,
        scheduled_for
      ) VALUES (
        NEW.id,
        'reminder',
        greatest(now(), NEW.starts_at - INTERVAL '12 hours')
      )
      ON CONFLICT (booking_id, job_type, scheduled_for) DO NOTHING;
    END IF;

    IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' THEN
      INSERT INTO engagement.notification_jobs (
        booking_id,
        job_type,
        scheduled_for
      ) VALUES (
        NEW.id,
        'review_request',
        now()
      )
      ON CONFLICT (booking_id, job_type, scheduled_for) DO NOTHING;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_sync_booking_notification_jobs
  AFTER INSERT OR UPDATE OF status, starts_at
  ON scheduling.bookings
  FOR EACH ROW EXECUTE FUNCTION engagement.sync_booking_notification_jobs();

COMMENT ON FUNCTION engagement.whatsapp_message_retention_candidates(
  TIMESTAMPTZ, INTEGER
) IS
  'Returns rows older than four calendar months without deleting them; whole-row versus content-only cleanup remains an explicit deferred decision.';
