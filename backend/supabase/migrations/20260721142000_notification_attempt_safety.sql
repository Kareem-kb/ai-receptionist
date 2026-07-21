-- Notification delivery is intentionally at-most-once: an attempt is consumed
-- durably before the external provider call and is never reclaimed automatically.
-- An operator may clear an attempted timestamp after confirming with the provider
-- that no message was accepted.

ALTER TABLE public.appointments
ADD COLUMN IF NOT EXISTS reminder_attempted_at TIMESTAMPTZ;

ALTER TABLE public.appointments
ADD COLUMN IF NOT EXISTS reminder_attempt_start_time TIMESTAMPTZ;

ALTER TABLE public.appointments
ADD COLUMN IF NOT EXISTS review_request_attempted_at TIMESTAMPTZ;

-- Preserve any in-flight claims from the previous delivery implementation as
-- consumed attempts. Retrying them automatically could duplicate an accepted send.
UPDATE public.appointments
SET reminder_attempted_at = COALESCE(reminder_attempted_at, reminder_claimed_at),
    reminder_attempt_start_time = COALESCE(reminder_attempt_start_time, start_time)
WHERE reminder_claimed_at IS NOT NULL;

UPDATE public.appointments
SET review_request_attempted_at = COALESCE(
  review_request_attempted_at,
  review_request_claimed_at
)
WHERE review_request_claimed_at IS NOT NULL;

DROP INDEX IF EXISTS public.appointments_pending_reminder_idx;
CREATE INDEX appointments_pending_reminder_idx
ON public.appointments (start_time, reminder_attempted_at, reminder_attempt_start_time)
WHERE status = 'scheduled' AND reminder_sent = false;

DROP INDEX IF EXISTS public.appointments_pending_review_request_idx;
CREATE INDEX appointments_pending_review_request_idx
ON public.appointments (updated_at)
WHERE status = 'completed'
  AND review_request_sent_at IS NULL
  AND review_request_attempted_at IS NULL;

COMMENT ON COLUMN public.appointments.reminder_attempted_at IS
  'Durable at-most-once reminder attempt marker; never clear automatically after a failed/unknown provider call.';

COMMENT ON COLUMN public.appointments.reminder_attempt_start_time IS
  'Appointment start_time revision consumed by the most recent reminder attempt.';

COMMENT ON COLUMN public.appointments.review_request_attempted_at IS
  'Durable at-most-once review-request attempt marker; never clear automatically after a failed/unknown provider call.';
