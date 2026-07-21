-- Preserve service-specific appointment durations and make interval conflicts
-- impossible even when two booking transactions race one another.

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

CREATE OR REPLACE FUNCTION public.enforce_appointment_rules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
    local_start TIMESTAMP;
    local_end TIMESTAMP;
    slot_dow INT;
    opening_time TIME;
    closing_time TIME;
BEGIN
    -- Historical and terminal appointments do not reserve clinic capacity.
    IF NEW.status <> 'scheduled' THEN
        RETURN NEW;
    END IF;

    -- Staff-created appointments still omit end_time. Keep the legacy 30-minute
    -- default for that case, but never overwrite a duration supplied by the AI
    -- availability flow or another trusted caller.
    IF NEW.end_time IS NULL THEN
        NEW.end_time := NEW.start_time + INTERVAL '30 minutes';
    END IF;

    IF NEW.end_time <= NEW.start_time THEN
        RAISE EXCEPTION 'Appointment end time must be after its start time.';
    END IF;

    local_start := NEW.start_time AT TIME ZONE 'Asia/Riyadh';
    local_end := NEW.end_time AT TIME ZONE 'Asia/Riyadh';
    slot_dow := EXTRACT(DOW FROM local_start);

    IF EXTRACT(MINUTE FROM local_start) NOT IN (0, 30)
       OR EXTRACT(SECOND FROM local_start) <> 0 THEN
        RAISE EXCEPTION 'Appointment start time must fall exactly on the hour or half-hour.';
    END IF;

    IF EXTRACT(SECOND FROM local_end) <> 0 THEN
        RAISE EXCEPTION 'Appointment end time must fall on a whole minute.';
    END IF;

    IF NEW.start_time < NOW() THEN
        RAISE EXCEPTION 'Appointment start time cannot be in the past.';
    END IF;

    IF NEW.start_time > (NOW() + INTERVAL '4 months') THEN
        RAISE EXCEPTION 'Appointment start time cannot be more than four months in the future.';
    END IF;

    IF local_start::date <> local_end::date THEN
        RAISE EXCEPTION 'Appointment start and end times must fall on the same clinic day.';
    END IF;

    IF slot_dow = 5 THEN
        RAISE EXCEPTION 'Clinic is closed on Fridays.';
    ELSIF slot_dow = 6 THEN
        opening_time := TIME '10:00';
        closing_time := TIME '18:00';
    ELSE
        opening_time := TIME '08:00';
        closing_time := TIME '22:00';
    END IF;

    IF local_start::time < opening_time OR local_end::time > closing_time THEN
        IF slot_dow = 6 THEN
            RAISE EXCEPTION 'Saturday working hours are 10:00 AM to 06:00 PM.';
        END IF;
        RAISE EXCEPTION 'Sunday to Thursday working hours are 08:00 AM to 10:00 PM.';
    END IF;

    -- Treat appointment intervals as [start, end): ending exactly at 12:00 or
    -- starting exactly at 13:00 is valid, while crossing the break is not.
    IF local_start::time < TIME '13:00' AND local_end::time > TIME '12:00' THEN
        RAISE EXCEPTION 'Cannot book across the 12:00 PM to 1:00 PM lunch break.';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_appointment_rules ON public.appointments;
CREATE TRIGGER trg_enforce_appointment_rules
BEFORE INSERT OR UPDATE OF doctor_id, start_time, end_time, status
ON public.appointments
FOR EACH ROW
EXECUTE FUNCTION public.enforce_appointment_rules();

-- The old partial unique index only protected equal start times. A GiST
-- exclusion constraint protects every overlapping active interval and remains
-- race-safe. Deferring it lets a reschedule insert its replacement before the
-- original row is marked rescheduled within the same transaction.
DO $$
DECLARE
    existing_overlap RECORD;
BEGIN
    SELECT first_appointment.id AS first_id,
           second_appointment.id AS second_id,
           first_appointment.doctor_id
    INTO existing_overlap
    FROM public.appointments first_appointment
    JOIN public.appointments second_appointment
      ON second_appointment.doctor_id = first_appointment.doctor_id
     AND second_appointment.id > first_appointment.id
     AND second_appointment.status = 'scheduled'
     AND tstzrange(second_appointment.start_time, second_appointment.end_time, '[)') &&
         tstzrange(first_appointment.start_time, first_appointment.end_time, '[)')
    WHERE first_appointment.status = 'scheduled'
    LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION USING
          ERRCODE = 'check_violation',
          MESSAGE = format(
            'Cannot enable appointment interval integrity: scheduled appointments %s and %s overlap for doctor %s. Resolve the existing overlap and rerun the migration.',
            existing_overlap.first_id,
            existing_overlap.second_id,
            existing_overlap.doctor_id
          );
    END IF;
END;
$$;

DROP INDEX IF EXISTS public.unique_active_appointment;

ALTER TABLE public.appointments
DROP CONSTRAINT IF EXISTS appointments_doctor_scheduled_time_excl;

ALTER TABLE public.appointments
ADD CONSTRAINT appointments_doctor_scheduled_time_excl
EXCLUDE USING gist (
    doctor_id WITH =,
    tstzrange(start_time, end_time, '[)') WITH &&
)
WHERE (status = 'scheduled')
DEFERRABLE INITIALLY DEFERRED;

COMMENT ON CONSTRAINT appointments_doctor_scheduled_time_excl
ON public.appointments IS
  'Prevents overlapping scheduled intervals for the same doctor, including concurrent booking attempts.';
