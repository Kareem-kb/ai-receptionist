-- Current desired state for shared business configuration, people, and audit.

CREATE TABLE business.profile (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  business_type TEXT NOT NULL CHECK (char_length(btrim(business_type)) > 0),
  name TEXT NOT NULL CHECK (char_length(btrim(name)) > 0),
  currency CHAR(3) NOT NULL CHECK (currency = upper(currency)),
  default_language CHAR(2) NOT NULL DEFAULT 'en'
    CHECK (default_language = 'en'),
  timezone TEXT NOT NULL CHECK (char_length(btrim(timezone)) > 0),
  phone TEXT,
  address_text TEXT,
  map_url TEXT,
  parking_text TEXT,
  booking_horizon_days INTEGER NOT NULL CHECK (booking_horizon_days > 0),
  slot_interval_minutes INTEGER NOT NULL CHECK (slot_interval_minutes > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE business.people (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  person_type TEXT NOT NULL CHECK (
    person_type IN (
      'administrator', 'staff', 'doctor', 'lab_technician',
      'stylist', 'technician', 'other'
    )
  ),
  -- A dashboard permission is independent of the person's clinic job type.
  -- It is null for people who do not have dashboard access.
  dashboard_role TEXT CHECK (
    dashboard_role IS NULL OR dashboard_role IN ('owner', 'administrator', 'manager')
  ),
  -- Doctors are scheduling/catalog records, never dashboard accounts.
  CONSTRAINT business_people_doctors_not_dashboard_users CHECK (
    person_type <> 'doctor' OR (auth_user_id IS NULL AND dashboard_role IS NULL)
  ),
  display_name TEXT NOT NULL CHECK (char_length(btrim(display_name)) > 0),
  description TEXT,
  spoken_languages TEXT[] NOT NULL DEFAULT '{}',
  is_bookable BOOLEAN NOT NULL DEFAULT false,
  professional_data JSONB NOT NULL DEFAULT '{}'
    CHECK (jsonb_typeof(professional_data) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE business.audit_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_person_id UUID REFERENCES business.people(id) ON DELETE SET NULL,
  entity_type TEXT NOT NULL CHECK (char_length(btrim(entity_type)) > 0),
  record_id TEXT NOT NULL CHECK (char_length(btrim(record_id)) > 0),
  action TEXT NOT NULL CHECK (char_length(btrim(action)) > 0),
  old_values JSONB
    CHECK (old_values IS NULL OR jsonb_typeof(old_values) = 'object'),
  new_values JSONB
    CHECK (new_values IS NULL OR jsonb_typeof(new_values) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX audit_events_entity_record_created_idx
  ON business.audit_events (entity_type, record_id, created_at DESC);
CREATE INDEX audit_events_actor_idx
  ON business.audit_events (actor_person_id)
  WHERE actor_person_id IS NOT NULL;
CREATE UNIQUE INDEX business_people_single_owner_idx
  ON business.people (dashboard_role)
  WHERE dashboard_role = 'owner';

CREATE OR REPLACE FUNCTION business.is_dashboard_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM business.people AS person
    WHERE person.auth_user_id = auth.uid()
      AND person.dashboard_role IS NOT NULL
  );
$$;

CREATE OR REPLACE FUNCTION business.prevent_audit_event_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'business.audit_events is append-only.'
    USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER trg_audit_events_append_only
  BEFORE UPDATE OR DELETE ON business.audit_events
  FOR EACH ROW EXECUTE FUNCTION business.prevent_audit_event_mutation();

CREATE OR REPLACE FUNCTION business.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF session_user = 'postgres'
    AND current_setting('app.suppress_audit', true) = 'on'
  THEN
    RETURN NEW;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION business.audit_row_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  actor_id UUID;
  configured_actor_id TEXT;
  row_id TEXT;
BEGIN
  IF session_user = 'postgres'
    AND current_setting('app.suppress_audit', true) = 'on'
  THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  configured_actor_id := NULLIF(
    current_setting('app.actor_person_id', true),
    ''
  );

  IF configured_actor_id IS NOT NULL THEN
    SELECT person.id
    INTO actor_id
    FROM business.people AS person
    WHERE person.id = configured_actor_id::UUID;
  ELSE
    SELECT person.id
    INTO actor_id
    FROM business.people AS person
    WHERE person.auth_user_id = auth.uid();
  END IF;

  IF TG_OP = 'DELETE' THEN
    row_id := to_jsonb(OLD)->>'id';
  ELSE
    row_id := to_jsonb(NEW)->>'id';
  END IF;

  INSERT INTO business.audit_events (
    actor_person_id,
    entity_type,
    record_id,
    action,
    old_values,
    new_values
  ) VALUES (
    actor_id,
    TG_ARGV[0],
    COALESCE(row_id, TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME),
    lower(TG_OP),
    CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN to_jsonb(OLD) END,
    CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN to_jsonb(NEW) END
  );

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_business_profile_updated_at
  BEFORE UPDATE ON business.profile
  FOR EACH ROW EXECUTE FUNCTION business.set_updated_at();

CREATE TRIGGER trg_people_updated_at
  BEFORE UPDATE ON business.people
  FOR EACH ROW EXECUTE FUNCTION business.set_updated_at();

CREATE TRIGGER trg_business_profile_audit
  AFTER INSERT OR UPDATE OR DELETE ON business.profile
  FOR EACH ROW EXECUTE FUNCTION business.audit_row_change('business.profile');

CREATE TRIGGER trg_people_audit
  AFTER INSERT OR UPDATE OR DELETE ON business.people
  FOR EACH ROW EXECUTE FUNCTION business.audit_row_change('business.people');
