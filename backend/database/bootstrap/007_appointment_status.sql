-- Keep one active appointment state. Legacy pending and confirmed records are
-- normalized to scheduled appointments; cancelled/rescheduled remain history.

BEGIN;

ALTER TABLE public.appointments
  ALTER COLUMN status SET DEFAULT 'scheduled',
  ALTER COLUMN status SET NOT NULL;

ALTER TABLE public.appointments
  DROP CONSTRAINT IF EXISTS appointments_status_check;

-- Historical appointments can be in the past. Temporarily disable the booking
-- rules trigger while normalizing status labels; the transaction guarantees it
-- is restored if any later statement fails.
ALTER TABLE public.appointments DISABLE TRIGGER trg_enforce_appointment_rules;

UPDATE public.appointments
SET status = 'cancelled'
WHERE status = 'canceled';

UPDATE public.appointments
SET status = 'scheduled'
WHERE status IN ('pending', 'confirmed');

ALTER TABLE public.appointments ENABLE TRIGGER trg_enforce_appointment_rules;

ALTER TABLE public.appointments
  ADD CONSTRAINT appointments_status_check
  CHECK (status IN ('scheduled', 'cancelled', 'rescheduled'));

DROP INDEX IF EXISTS public.unique_active_appointment;

CREATE UNIQUE INDEX unique_active_appointment
ON public.appointments (doctor_id, start_time)
WHERE status = 'scheduled';

COMMIT;
