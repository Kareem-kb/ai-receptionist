-- Persist the operational settings that availability previously read from
-- in-process fallback constants. These tables remain server-side only.

CREATE TABLE private.clinic_settings (
  id TEXT PRIMARY KEY DEFAULT 'default' CHECK (id = 'default'),
  clinic_name TEXT NOT NULL CHECK (char_length(trim(clinic_name)) > 0),
  timezone TEXT NOT NULL DEFAULT 'Asia/Riyadh' CHECK (char_length(trim(timezone)) > 0),
  booking_horizon_days INTEGER NOT NULL CHECK (booking_horizon_days BETWEEN 1 AND 365),
  slot_interval_minutes INTEGER NOT NULL CHECK (slot_interval_minutes BETWEEN 5 AND 120),
  default_assessment_minutes INTEGER NOT NULL CHECK (default_assessment_minutes BETWEEN 5 AND 480),
  phone TEXT NOT NULL,
  address_en TEXT NOT NULL,
  address_ar TEXT NOT NULL,
  map_url TEXT NOT NULL,
  parking_en TEXT NOT NULL,
  parking_ar TEXT NOT NULL,
  working_hours JSONB NOT NULL CHECK (jsonb_typeof(working_hours) = 'object'),
  break_rules JSONB NOT NULL CHECK (jsonb_typeof(break_rules) = 'object'),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE private.clinic_closures (
  closed_on DATE PRIMARY KEY,
  reason_en TEXT NOT NULL DEFAULT '',
  reason_ar TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE private.doctor_schedule_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id UUID NOT NULL REFERENCES public.doctors(id) ON DELETE CASCADE,
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  start_local TIME NOT NULL,
  end_local TIME NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (doctor_id, day_of_week, start_local, end_local),
  CHECK (end_local > start_local)
);

CREATE INDEX doctor_schedule_rules_lookup_idx
  ON private.doctor_schedule_rules (doctor_id, day_of_week)
  WHERE is_active;

CREATE TABLE private.service_scheduling (
  service_id UUID PRIMARY KEY REFERENCES private.catalog_services(id) ON DELETE CASCADE,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes BETWEEN 5 AND 480),
  buffer_before_minutes INTEGER NOT NULL DEFAULT 0 CHECK (buffer_before_minutes BETWEEN 0 AND 120),
  buffer_after_minutes INTEGER NOT NULL DEFAULT 0 CHECK (buffer_after_minutes BETWEEN 0 AND 120),
  booking_mode TEXT NOT NULL DEFAULT 'assessment' CHECK (booking_mode IN ('procedure', 'assessment')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE private.clinic_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE private.clinic_closures FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE private.doctor_schedule_rules FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE private.service_scheduling FROM PUBLIC, anon, authenticated;

INSERT INTO private.clinic_settings (
  id,
  clinic_name,
  timezone,
  booking_horizon_days,
  slot_interval_minutes,
  default_assessment_minutes,
  phone,
  address_en,
  address_ar,
  map_url,
  parking_en,
  parking_ar,
  working_hours,
  break_rules
) VALUES (
  'default',
  'East Jeddah General Hospital',
  'Asia/Riyadh',
  120,
  30,
  30,
  '+966 12 555 0100',
  'Building 45, Prince Sultan Road, Al-Zahra District, Jeddah',
  'مبنى 45، طريق الأمير سلطان، حي الزهراء، جدة',
  'https://maps.google.com/?q=Building+45,+Prince+Sultan+Road,+Al+Zahra+District,+Jeddah',
  'Free underground parking is available through Al-Batarji Street. Valet availability and charges require reception confirmation.',
  'يتوفر موقف مجاني تحت الأرض عبر شارع البترجي. خدمة صف السيارات ورسومها تحتاج إلى تأكيد من الاستقبال.',
  '{"sunday_thursday":{"open":"08:00","close":"22:00"},"friday":null,"saturday":{"open":"10:00","close":"18:00"}}'::jsonb,
  '{"daily":[{"start":"12:00","end":"13:00"}]}'::jsonb
);

INSERT INTO private.doctor_schedule_rules (
  doctor_id,
  day_of_week,
  start_local,
  end_local
)
SELECT doctor.id, schedule.day_of_week, schedule.start_local, schedule.end_local
FROM public.doctors doctor
JOIN (VALUES
  ('Dr. Khalid Al-Faisal', 0, TIME '09:00', TIME '17:00'),
  ('Dr. Khalid Al-Faisal', 1, TIME '09:00', TIME '17:00'),
  ('Dr. Khalid Al-Faisal', 2, TIME '09:00', TIME '17:00'),
  ('Dr. Khalid Al-Faisal', 3, TIME '09:00', TIME '17:00'),
  ('Dr. Sarah Othman', 1, TIME '14:00', TIME '22:00'),
  ('Dr. Sarah Othman', 2, TIME '14:00', TIME '22:00'),
  ('Dr. Sarah Othman', 3, TIME '14:00', TIME '22:00'),
  ('Dr. Sarah Othman', 4, TIME '14:00', TIME '22:00'),
  ('Dr. Sarah Othman', 6, TIME '10:00', TIME '18:00'),
  ('Dr. Mohammed Al-Dosari', 0, TIME '10:00', TIME '18:00'),
  ('Dr. Mohammed Al-Dosari', 2, TIME '10:00', TIME '18:00'),
  ('Dr. Mohammed Al-Dosari', 4, TIME '10:00', TIME '18:00'),
  ('Dr. Laila Mahmoud', 0, TIME '13:00', TIME '21:00'),
  ('Dr. Laila Mahmoud', 1, TIME '13:00', TIME '21:00'),
  ('Dr. Laila Mahmoud', 2, TIME '13:00', TIME '21:00'),
  ('Dr. Laila Mahmoud', 3, TIME '13:00', TIME '21:00'),
  ('Dr. Laila Mahmoud', 4, TIME '13:00', TIME '21:00'),
  ('Dr. Rania El-Sayed', 0, TIME '09:00', TIME '17:00'),
  ('Dr. Rania El-Sayed', 1, TIME '09:00', TIME '17:00'),
  ('Dr. Rania El-Sayed', 2, TIME '09:00', TIME '17:00'),
  ('Dr. Rania El-Sayed', 3, TIME '09:00', TIME '17:00'),
  ('Dr. Rania El-Sayed', 6, TIME '10:00', TIME '14:00'),
  ('Dr. Noura Al-Juhani', 1, TIME '14:00', TIME '22:00'),
  ('Dr. Noura Al-Juhani', 2, TIME '14:00', TIME '22:00'),
  ('Dr. Noura Al-Juhani', 3, TIME '14:00', TIME '22:00'),
  ('Dr. Noura Al-Juhani', 4, TIME '14:00', TIME '22:00'),
  ('Dr. Tariq Abdullah', 0, TIME '16:00', TIME '22:00'),
  ('Dr. Tariq Abdullah', 2, TIME '16:00', TIME '22:00'),
  ('Dr. Tariq Abdullah', 3, TIME '16:00', TIME '22:00'),
  ('Dr. Fadi Haddad', 0, TIME '10:00', TIME '18:00'),
  ('Dr. Fadi Haddad', 1, TIME '10:00', TIME '18:00'),
  ('Dr. Fadi Haddad', 2, TIME '10:00', TIME '18:00'),
  ('Dr. Fadi Haddad', 3, TIME '10:00', TIME '18:00'),
  ('Dr. Fadi Haddad', 4, TIME '10:00', TIME '18:00'),
  ('Dr. Yasmin Tariq', 1, TIME '14:00', TIME '22:00'),
  ('Dr. Yasmin Tariq', 2, TIME '14:00', TIME '22:00'),
  ('Dr. Yasmin Tariq', 3, TIME '14:00', TIME '22:00'),
  ('Dr. Yasmin Tariq', 6, TIME '10:00', TIME '18:00')
) AS schedule(doctor_name, day_of_week, start_local, end_local)
  ON doctor.name = schedule.doctor_name
ON CONFLICT (doctor_id, day_of_week, start_local, end_local) DO NOTHING;

INSERT INTO private.service_scheduling (
  service_id,
  duration_minutes,
  booking_mode
)
SELECT service.id, settings.default_assessment_minutes, 'assessment'
FROM private.catalog_services service
CROSS JOIN private.clinic_settings settings
WHERE settings.id = 'default'
ON CONFLICT (service_id) DO NOTHING;

CREATE OR REPLACE FUNCTION private.ensure_default_service_scheduling()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  INSERT INTO private.service_scheduling (service_id, duration_minutes, booking_mode)
  SELECT NEW.id, settings.default_assessment_minutes, 'assessment'
  FROM private.clinic_settings settings
  WHERE settings.id = 'default'
  ON CONFLICT (service_id) DO NOTHING;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION private.ensure_default_service_scheduling()
  FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_catalog_service_default_scheduling
AFTER INSERT ON private.catalog_services
FOR EACH ROW
EXECUTE FUNCTION private.ensure_default_service_scheduling();

-- Keep database-side booking validation aligned with the persisted operating
-- hours, slot interval, closure calendar, and daily breaks.
CREATE OR REPLACE FUNCTION public.enforce_appointment_rules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
  settings private.clinic_settings%ROWTYPE;
  local_start TIMESTAMP;
  local_end TIMESTAMP;
  slot_dow INTEGER;
  slot_minute INTEGER;
  opening_time TIME;
  closing_time TIME;
  schedule_exists BOOLEAN;
BEGIN
  IF NEW.status <> 'scheduled' THEN
    RETURN NEW;
  END IF;

  SELECT * INTO settings
  FROM private.clinic_settings
  WHERE id = 'default';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Clinic scheduling settings are not configured.';
  END IF;

  IF NEW.end_time IS NULL THEN
    NEW.end_time := NEW.start_time + (settings.default_assessment_minutes * INTERVAL '1 minute');
  END IF;

  IF NEW.end_time <= NEW.start_time THEN
    RAISE EXCEPTION 'Appointment end time must be after its start time.';
  END IF;

  local_start := NEW.start_time AT TIME ZONE settings.timezone;
  local_end := NEW.end_time AT TIME ZONE settings.timezone;
  slot_dow := EXTRACT(DOW FROM local_start);
  slot_minute := EXTRACT(HOUR FROM local_start)::INTEGER * 60
    + EXTRACT(MINUTE FROM local_start)::INTEGER;

  IF slot_minute % settings.slot_interval_minutes <> 0
     OR EXTRACT(SECOND FROM local_start) <> 0 THEN
    RAISE EXCEPTION 'Appointment start time does not match the configured slot interval.';
  END IF;

  IF EXTRACT(SECOND FROM local_end) <> 0 THEN
    RAISE EXCEPTION 'Appointment end time must fall on a whole minute.';
  END IF;

  IF NEW.start_time < NOW() THEN
    RAISE EXCEPTION 'Appointment start time cannot be in the past.';
  END IF;

  IF NEW.start_time > NOW() + (settings.booking_horizon_days * INTERVAL '1 day') THEN
    RAISE EXCEPTION 'Appointment start time is outside the configured booking horizon.';
  END IF;

  IF local_start::date <> local_end::date THEN
    RAISE EXCEPTION 'Appointment start and end times must fall on the same clinic day.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM private.clinic_closures closure
    WHERE closure.closed_on = local_start::date
  ) THEN
    RAISE EXCEPTION 'Clinic is closed on the selected date.';
  END IF;

  IF slot_dow = 5 THEN
    RAISE EXCEPTION 'Clinic is closed on Fridays.';
  ELSIF slot_dow = 6 THEN
    opening_time := (settings.working_hours->'saturday'->>'open')::TIME;
    closing_time := (settings.working_hours->'saturday'->>'close')::TIME;
  ELSE
    opening_time := (settings.working_hours->'sunday_thursday'->>'open')::TIME;
    closing_time := (settings.working_hours->'sunday_thursday'->>'close')::TIME;
  END IF;

  IF opening_time IS NULL OR closing_time IS NULL
     OR local_start::time < opening_time OR local_end::time > closing_time THEN
    RAISE EXCEPTION 'Appointment is outside the configured clinic working hours.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(COALESCE(settings.break_rules->'daily', '[]'::jsonb)) AS break_rule
    WHERE local_start::time < (break_rule->>'end')::TIME
      AND local_end::time > (break_rule->>'start')::TIME
  ) THEN
    RAISE EXCEPTION 'Appointment overlaps a configured clinic break.';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM private.doctor_schedule_rules rule
    WHERE rule.doctor_id = NEW.doctor_id
      AND rule.is_active
  ) INTO schedule_exists;

  IF schedule_exists AND NOT EXISTS (
    SELECT 1
    FROM private.doctor_schedule_rules rule
    WHERE rule.doctor_id = NEW.doctor_id
      AND rule.is_active
      AND rule.day_of_week = slot_dow
      AND local_start::time >= rule.start_local
      AND local_end::time <= rule.end_local
  ) THEN
    RAISE EXCEPTION 'Appointment is outside the configured doctor schedule.';
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON TABLE private.clinic_settings IS
  'Authoritative clinic-wide booking policy, hours, and location settings.';
COMMENT ON TABLE private.clinic_closures IS
  'Full-day clinic closures applied by availability and database validation.';
COMMENT ON TABLE private.doctor_schedule_rules IS
  'Recurring clinic-local doctor working windows used by availability.';
COMMENT ON TABLE private.service_scheduling IS
  'Per-service appointment duration, buffers, and booking mode.';
