-- Terminal appointment updates (including review-delivery bookkeeping) must not
-- be revalidated as new bookings after their start time has passed.
CREATE OR REPLACE FUNCTION public.enforce_appointment_rules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
    slot_hour INT;
    slot_minute INT;
    slot_second INT;
    slot_dow INT;
BEGIN
    IF NEW.status <> 'scheduled' THEN
        RETURN NEW;
    END IF;

    slot_hour := EXTRACT(HOUR FROM NEW.start_time AT TIME ZONE 'Asia/Riyadh');
    slot_minute := EXTRACT(MINUTE FROM NEW.start_time AT TIME ZONE 'Asia/Riyadh');
    slot_second := EXTRACT(SECOND FROM NEW.start_time AT TIME ZONE 'Asia/Riyadh');
    slot_dow := EXTRACT(DOW FROM NEW.start_time AT TIME ZONE 'Asia/Riyadh');

    IF slot_minute NOT IN (0, 30) OR slot_second != 0 THEN
        RAISE EXCEPTION 'Appointment start_time must be exactly on the hour or half-hour (minute 00 or 30).';
    END IF;

    IF NEW.start_time < NOW() THEN
        RAISE EXCEPTION 'Appointment start_time cannot be in the past.';
    END IF;

    IF NEW.start_time > (NOW() + INTERVAL '4 months') THEN
        RAISE EXCEPTION 'Appointment start_time cannot be more than 4 months in the future.';
    END IF;

    NEW.end_time := NEW.start_time + INTERVAL '30 minutes';

    IF slot_dow = 5 THEN
        RAISE EXCEPTION 'Clinic is closed on Fridays.';
    END IF;

    IF slot_hour = 12 THEN
        RAISE EXCEPTION 'Cannot book during the 12:00 PM to 1:00 PM lunch break.';
    END IF;

    IF slot_dow = 6 THEN
        IF slot_hour < 10 OR (slot_hour = 17 AND slot_minute > 30) OR slot_hour > 17 THEN
            RAISE EXCEPTION 'Saturday working hours are 10:00 AM to 06:00 PM.';
        END IF;
    ELSE
        IF slot_hour < 8 OR (slot_hour = 21 AND slot_minute > 30) OR slot_hour > 21 THEN
            RAISE EXCEPTION 'Sunday to Thursday working hours are 08:00 AM to 10:00 PM.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

ALTER TABLE public.appointments
ADD COLUMN IF NOT EXISTS review_request_claimed_at TIMESTAMPTZ;

ALTER TABLE public.appointments
ADD COLUMN IF NOT EXISTS review_request_sent_at TIMESTAMPTZ;

-- Do not send review requests for visits that predate this feature's deployment.
UPDATE public.appointments
SET review_request_sent_at = now()
WHERE status = 'completed';

CREATE INDEX IF NOT EXISTS appointments_pending_review_request_idx
ON public.appointments (review_request_claimed_at, updated_at)
WHERE status = 'completed' AND review_request_sent_at IS NULL;

ALTER TABLE private.channel_messages
DROP CONSTRAINT IF EXISTS channel_messages_purpose_check;

ALTER TABLE private.channel_messages
ADD CONSTRAINT channel_messages_purpose_check
CHECK (purpose IN (
  'customer_message',
  'assistant_reply',
  'reminder',
  'review_request',
  'verification',
  'fallback',
  'status'
));
