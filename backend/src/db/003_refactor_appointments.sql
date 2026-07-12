-- This migration script refactors the appointment and booking system.
-- Purpose: It drops older overlapping booking tables, standardizes on an 'appointments' table,
-- and ensures doctors and schedules are structured properly for the AI booking tools.

-- 1. Drop existing tables if they exist
DROP TABLE IF EXISTS public.bookings CASCADE;
DROP TABLE IF EXISTS public.slots CASCADE;
DROP TABLE IF EXISTS public.appointments CASCADE;

-- 2. Create the Appointments table
CREATE TABLE IF NOT EXISTS public.appointments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id UUID REFERENCES public.doctors(id) ON DELETE CASCADE,
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  patient_phone TEXT NOT NULL,
  patient_name TEXT NOT NULL,
  visit_reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'cancelled', 'rescheduled')),
  created_at TIMESTAMPTZ DEFAULT now()
);

-- 3. Add Unique Constraint to prevent double booking the exact same time for the same doctor
-- Only active appointments reserve a slot. Cancelled and rescheduled records
-- no longer block availability.
CREATE UNIQUE INDEX unique_active_appointment 
ON public.appointments (doctor_id, start_time) 
WHERE status = 'scheduled';

-- 4. Create the Trigger Function to enforce scheduling rules on appointments
CREATE OR REPLACE FUNCTION public.enforce_appointment_rules()
RETURNS trigger AS $$
DECLARE
    slot_hour INT;
    slot_minute INT;
    slot_second INT;
    slot_dow INT;
BEGIN
    -- Only enforce rules for new bookings or if changing time
    IF NEW.status IN ('cancelled', 'rescheduled') THEN
        RETURN NEW;
    END IF;

    -- Extract time components in Saudi Arabia timezone (Asia/Riyadh)
    slot_hour := EXTRACT(HOUR FROM NEW.start_time AT TIME ZONE 'Asia/Riyadh');
    slot_minute := EXTRACT(MINUTE FROM NEW.start_time AT TIME ZONE 'Asia/Riyadh');
    slot_second := EXTRACT(SECOND FROM NEW.start_time AT TIME ZONE 'Asia/Riyadh');
    slot_dow := EXTRACT(DOW FROM NEW.start_time AT TIME ZONE 'Asia/Riyadh'); -- 0=Sunday, 6=Saturday

    -- Rule 1: Must be exactly on the hour (00) or half-hour (30)
    IF slot_minute NOT IN (0, 30) OR slot_second != 0 THEN
        RAISE EXCEPTION 'Appointment start_time must be exactly on the hour or half-hour (minute 00 or 30).';
    END IF;

    -- Rule 2: Cannot be in the past
    IF NEW.start_time < NOW() THEN
        RAISE EXCEPTION 'Appointment start_time cannot be in the past.';
    END IF;

    -- Rule 3: Four-calendar-month booking limit
    IF NEW.start_time > (NOW() + INTERVAL '4 months') THEN
        RAISE EXCEPTION 'Appointment start_time cannot be more than 4 months in the future.';
    END IF;

    -- Rule 4: End time must exactly match start time + 30 mins
    NEW.end_time := NEW.start_time + INTERVAL '30 minutes';

    -- Rule 5: Friday is completely closed
    IF slot_dow = 5 THEN
        RAISE EXCEPTION 'Clinic is closed on Fridays.';
    END IF;

    -- Rule 6: Lunch break is 12:00 PM to 1:00 PM (12:00 and 12:30 slots are invalid)
    IF slot_hour = 12 THEN
        RAISE EXCEPTION 'Cannot book during the 12:00 PM to 1:00 PM lunch break.';
    END IF;

    -- Rule 7: Working hours
    IF slot_dow = 6 THEN
        -- Saturday: 10:00 AM to 06:00 PM (last slot starts at 17:30)
        IF slot_hour < 10 OR (slot_hour = 17 AND slot_minute > 30) OR slot_hour > 17 THEN
            RAISE EXCEPTION 'Saturday working hours are 10:00 AM to 06:00 PM.';
        END IF;
    ELSE
        -- Sunday to Thursday: 08:00 AM to 10:00 PM (last slot starts at 21:30)
        IF slot_hour < 8 OR (slot_hour = 21 AND slot_minute > 30) OR slot_hour > 21 THEN
            RAISE EXCEPTION 'Sunday to Thursday working hours are 08:00 AM to 10:00 PM.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 5. Attach the Trigger to the appointments table
DROP TRIGGER IF EXISTS trg_enforce_appointment_rules ON public.appointments;
CREATE TRIGGER trg_enforce_appointment_rules
BEFORE INSERT OR UPDATE ON public.appointments
FOR EACH ROW
EXECUTE FUNCTION public.enforce_appointment_rules();
