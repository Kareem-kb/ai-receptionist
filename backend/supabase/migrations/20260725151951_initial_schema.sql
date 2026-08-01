-- Clean initial migration generated from the canonical declarative schema files.
-- Edit supabase/schemas first; regenerate migrations through the Supabase CLI.

-- Source: backend/supabase/schemas/00_extensions.sql
-- Declarative source of truth. Do not apply this file directly.
-- Supabase reads schema files in config.toml order and generates migrations.

CREATE SCHEMA IF NOT EXISTS extensions;

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
ALTER EXTENSION pgcrypto SET SCHEMA extensions;

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;
ALTER EXTENSION vector SET SCHEMA extensions;

CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;
ALTER EXTENSION "uuid-ossp" SET SCHEMA extensions;

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;
ALTER EXTENSION btree_gist SET SCHEMA extensions;

CREATE SCHEMA IF NOT EXISTS business;
CREATE SCHEMA IF NOT EXISTS catalog;
CREATE SCHEMA IF NOT EXISTS scheduling;
CREATE SCHEMA IF NOT EXISTS engagement;
CREATE SCHEMA IF NOT EXISTS automation;
CREATE SCHEMA IF NOT EXISTS knowledge;
CREATE SCHEMA IF NOT EXISTS clinical;

-- Source: backend/supabase/schemas/10_business.sql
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
  whatsapp_account_id TEXT,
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

-- Source: backend/supabase/schemas/20_catalog.sql
-- Current desired state for the English-authoritative service catalog.

CREATE TABLE catalog.categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE CHECK (char_length(btrim(name)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE catalog.services (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL
    REFERENCES catalog.categories(id) ON DELETE RESTRICT,
  title TEXT NOT NULL CHECK (char_length(btrim(title)) > 0),
  description TEXT,
  keywords TEXT[] NOT NULL DEFAULT '{}'
    CHECK (array_position(keywords, NULL) IS NULL),
  price NUMERIC(12,2) NOT NULL CHECK (price >= 0),
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
  buffer_before_minutes INTEGER NOT NULL DEFAULT 0
    CHECK (buffer_before_minutes >= 0),
  buffer_after_minutes INTEGER NOT NULL DEFAULT 0
    CHECK (buffer_after_minutes >= 0),
  publication_status TEXT NOT NULL DEFAULT 'draft'
    CHECK (publication_status IN ('draft', 'approved')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE catalog.promotions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL CHECK (char_length(btrim(title)) > 0),
  description TEXT,
  discount_type TEXT NOT NULL
    CHECK (discount_type IN ('percentage', 'fixed')),
  discount_value NUMERIC(12,2) NOT NULL CHECK (discount_value >= 0),
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  publication_status TEXT NOT NULL DEFAULT 'draft'
    CHECK (publication_status IN ('draft', 'approved')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR starts_at IS NULL OR starts_at < ends_at),
  CHECK (discount_type <> 'percentage' OR discount_value <= 100)
);

CREATE TABLE catalog.promotion_services (
  promotion_id UUID NOT NULL
    REFERENCES catalog.promotions(id) ON DELETE CASCADE,
  service_id UUID NOT NULL
    REFERENCES catalog.services(id) ON DELETE CASCADE,
  PRIMARY KEY (promotion_id, service_id)
);

CREATE TABLE catalog.service_components (
  package_service_id UUID NOT NULL
    REFERENCES catalog.services(id) ON DELETE CASCADE,
  component_service_id UUID NOT NULL
    REFERENCES catalog.services(id) ON DELETE RESTRICT,
  quantity NUMERIC(10,2) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  PRIMARY KEY (package_service_id, component_service_id),
  CHECK (package_service_id <> component_service_id)
);

CREATE INDEX services_category_idx
  ON catalog.services (category_id);
CREATE INDEX promotion_services_service_idx
  ON catalog.promotion_services (service_id, promotion_id);
CREATE INDEX service_components_component_idx
  ON catalog.service_components (component_service_id, package_service_id);

CREATE VIEW catalog.service_discovery_v
WITH (security_invoker = true)
AS
SELECT
  service.id AS service_id,
  service.title,
  category.name AS category_name,
  service.keywords
FROM catalog.services AS service
JOIN catalog.categories AS category ON category.id = service.category_id
WHERE service.publication_status = 'approved';

CREATE VIEW catalog.approved_promotions_v
WITH (security_invoker = true)
AS
SELECT
  promotion.id AS promotion_id,
  relation.service_id,
  promotion.title,
  promotion.description,
  promotion.discount_type,
  promotion.discount_value,
  promotion.starts_at,
  promotion.ends_at
FROM catalog.promotions AS promotion
JOIN catalog.promotion_services AS relation
  ON relation.promotion_id = promotion.id
JOIN catalog.services AS service
  ON service.id = relation.service_id
WHERE promotion.publication_status = 'approved'
  AND service.publication_status = 'approved'
  AND (promotion.starts_at IS NULL OR promotion.starts_at <= now())
  AND (promotion.ends_at IS NULL OR promotion.ends_at > now());

CREATE OR REPLACE FUNCTION catalog.approved_service_details(
  requested_service_ids UUID[]
)
RETURNS TABLE (
  service_id UUID,
  title TEXT,
  description TEXT,
  category_name TEXT,
  keywords TEXT[],
  price NUMERIC(12,2),
  currency CHAR(3),
  duration_minutes INTEGER,
  buffer_before_minutes INTEGER,
  buffer_after_minutes INTEGER
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
  SELECT
    service.id,
    service.title,
    service.description,
    category.name,
    service.keywords,
    service.price,
    profile.currency,
    service.duration_minutes,
    service.buffer_before_minutes,
    service.buffer_after_minutes
  FROM catalog.services AS service
  JOIN catalog.categories AS category ON category.id = service.category_id
  CROSS JOIN business.profile AS profile
  WHERE service.id = ANY(requested_service_ids)
    AND service.publication_status = 'approved'
  ORDER BY array_position(requested_service_ids, service.id);
$$;

CREATE TRIGGER trg_categories_updated_at
  BEFORE UPDATE ON catalog.categories
  FOR EACH ROW EXECUTE FUNCTION business.set_updated_at();
CREATE TRIGGER trg_services_updated_at
  BEFORE UPDATE ON catalog.services
  FOR EACH ROW EXECUTE FUNCTION business.set_updated_at();
CREATE TRIGGER trg_promotions_updated_at
  BEFORE UPDATE ON catalog.promotions
  FOR EACH ROW EXECUTE FUNCTION business.set_updated_at();

CREATE TRIGGER trg_categories_audit
  AFTER INSERT OR UPDATE OR DELETE ON catalog.categories
  FOR EACH ROW EXECUTE FUNCTION business.audit_row_change('catalog.category');
CREATE TRIGGER trg_services_audit
  AFTER INSERT OR UPDATE OR DELETE ON catalog.services
  FOR EACH ROW EXECUTE FUNCTION business.audit_row_change('catalog.service');
CREATE TRIGGER trg_promotions_audit
  AFTER INSERT OR UPDATE OR DELETE ON catalog.promotions
  FOR EACH ROW EXECUTE FUNCTION business.audit_row_change('catalog.promotion');

COMMENT ON VIEW catalog.service_discovery_v IS
  'Complete approved catalog discovery payload: service_id, title, category_name, and keywords only.';

-- Source: backend/supabase/schemas/30_scheduling.sql
-- Current desired state for opening hours, qualifications, and bookings.

CREATE TABLE scheduling.opening_hours (
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  start_local TIME NOT NULL,
  end_local TIME NOT NULL,
  PRIMARY KEY (day_of_week, start_local, end_local),
  CHECK (start_local < end_local)
);

CREATE TABLE scheduling.closures (
  closed_on DATE PRIMARY KEY,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE scheduling.person_working_hours (
  person_id UUID NOT NULL
    REFERENCES business.people(id) ON DELETE CASCADE,
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  start_local TIME NOT NULL,
  end_local TIME NOT NULL,
  PRIMARY KEY (person_id, day_of_week, start_local, end_local),
  CHECK (start_local < end_local)
);

CREATE TABLE scheduling.person_services (
  person_id UUID NOT NULL
    REFERENCES business.people(id) ON DELETE CASCADE,
  service_id UUID NOT NULL
    REFERENCES catalog.services(id) ON DELETE CASCADE,
  PRIMARY KEY (person_id, service_id)
);

CREATE TABLE scheduling.bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID,
  person_id UUID NOT NULL
    REFERENCES business.people(id) ON DELETE RESTRICT,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  reserved_from TIMESTAMPTZ NOT NULL,
  reserved_until TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'confirmed'
    CHECK (status IN ('confirmed', 'cancelled', 'completed', 'no_show')),
  customer_name_snapshot TEXT,
  customer_note TEXT,
  phone_hash TEXT,
  phone_ciphertext TEXT,
  replaced_by_booking_id UUID
    REFERENCES scheduling.bookings(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (starts_at < ends_at),
  CHECK (reserved_from < reserved_until),
  CHECK (reserved_from <= starts_at),
  CHECK (ends_at <= reserved_until)
);

CREATE TABLE scheduling.booking_services (
  booking_id UUID NOT NULL
    REFERENCES scheduling.bookings(id) ON DELETE CASCADE,
  ordinal SMALLINT NOT NULL CHECK (ordinal > 0),
  service_id UUID NOT NULL
    REFERENCES catalog.services(id) ON DELETE RESTRICT,
  quoted_price NUMERIC(12,2) NOT NULL CHECK (quoted_price >= 0),
  service_starts_at TIMESTAMPTZ NOT NULL,
  service_ends_at TIMESTAMPTZ NOT NULL,
  buffer_before_minutes INTEGER NOT NULL CHECK (buffer_before_minutes >= 0),
  buffer_after_minutes INTEGER NOT NULL CHECK (buffer_after_minutes >= 0),
  PRIMARY KEY (booking_id, ordinal),
  CHECK (service_starts_at < service_ends_at)
);

ALTER TABLE scheduling.bookings
  ADD CONSTRAINT bookings_person_confirmed_time_excl
  EXCLUDE USING gist (
    person_id WITH =,
    tstzrange(reserved_from, reserved_until, '[)') WITH &&
  )
  WHERE (status = 'confirmed');

CREATE INDEX person_services_service_idx
  ON scheduling.person_services (service_id, person_id);
CREATE INDEX person_working_hours_day_idx
  ON scheduling.person_working_hours (day_of_week, person_id);
CREATE INDEX bookings_person_idx
  ON scheduling.bookings (person_id);
CREATE INDEX bookings_customer_idx
  ON scheduling.bookings (customer_id)
  WHERE customer_id IS NOT NULL;
CREATE INDEX bookings_confirmed_person_starts_idx
  ON scheduling.bookings (person_id, starts_at)
  WHERE status = 'confirmed';
CREATE INDEX bookings_replacement_idx
  ON scheduling.bookings (replaced_by_booking_id)
  WHERE replaced_by_booking_id IS NOT NULL;
CREATE INDEX booking_services_service_idx
  ON scheduling.booking_services (service_id, booking_id);

CREATE OR REPLACE FUNCTION scheduling.validate_booking_graph()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
  target_booking_id UUID;
  booking_row scheduling.bookings%ROWTYPE;
  line_count INTEGER;
  first_start TIMESTAMPTZ;
  last_end TIMESTAMPTZ;
  earliest_reserved TIMESTAMPTZ;
  latest_reserved TIMESTAMPTZ;
BEGIN
  IF TG_TABLE_NAME = 'bookings' THEN
    target_booking_id := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN
    target_booking_id := OLD.booking_id;
  ELSE
    target_booking_id := NEW.booking_id;
  END IF;

  SELECT *
  INTO booking_row
  FROM scheduling.bookings
  WHERE id = target_booking_id;

  IF NOT FOUND THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  IF booking_row.status = 'confirmed' AND NOT EXISTS (
    SELECT 1
    FROM business.people AS person
    WHERE person.id = booking_row.person_id
      AND person.is_bookable
  ) THEN
    RAISE EXCEPTION 'Confirmed booking performer must be bookable.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM scheduling.booking_services AS line
    JOIN catalog.services AS service ON service.id = line.service_id
    WHERE line.booking_id = target_booking_id
      AND (
        service.publication_status <> 'approved'
        OR NOT EXISTS (
          SELECT 1
          FROM scheduling.person_services AS qualification
          WHERE qualification.person_id = booking_row.person_id
            AND qualification.service_id = line.service_id
        )
      )
  ) THEN
    RAISE EXCEPTION 'Every booking service must be approved and qualified for the performer.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      SELECT
        line.service_starts_at,
        lag(line.service_ends_at) OVER (ORDER BY line.ordinal) AS previous_end
      FROM scheduling.booking_services AS line
      WHERE line.booking_id = target_booking_id
    ) AS ordered_lines
    WHERE previous_end IS NOT NULL
      AND service_starts_at <> previous_end
  ) THEN
    RAISE EXCEPTION 'Booking services must be sequential and gap-free.';
  END IF;

  SELECT
    count(*),
    min(service_starts_at),
    max(service_ends_at),
    min(service_starts_at - buffer_before_minutes * INTERVAL '1 minute'),
    max(service_ends_at + buffer_after_minutes * INTERVAL '1 minute')
  INTO
    line_count,
    first_start,
    last_end,
    earliest_reserved,
    latest_reserved
  FROM scheduling.booking_services
  WHERE booking_id = target_booking_id;

  IF booking_row.status = 'confirmed' AND line_count = 0 THEN
    RAISE EXCEPTION 'Confirmed booking requires at least one service.';
  END IF;

  IF line_count > 0 AND (
    booking_row.starts_at <> first_start
    OR booking_row.ends_at <> last_end
    OR booking_row.reserved_from > earliest_reserved
    OR booking_row.reserved_until < latest_reserved
  ) THEN
    RAISE EXCEPTION 'Booking interval must cover every service and buffer.';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE CONSTRAINT TRIGGER trg_validate_booking
  AFTER INSERT OR UPDATE ON scheduling.bookings
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION scheduling.validate_booking_graph();

CREATE CONSTRAINT TRIGGER trg_validate_booking_service
  AFTER INSERT OR UPDATE OR DELETE ON scheduling.booking_services
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION scheduling.validate_booking_graph();

CREATE OR REPLACE FUNCTION scheduling.create_confirmed_booking(
  requested_person_id UUID,
  requested_starts_at TIMESTAMPTZ,
  requested_service_ids UUID[],
  requested_customer_id UUID DEFAULT NULL,
  customer_name TEXT DEFAULT NULL,
  customer_phone_hash TEXT DEFAULT NULL,
  customer_phone_ciphertext TEXT DEFAULT NULL,
  requested_booking_id UUID DEFAULT gen_random_uuid()
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
DECLARE
  requested_service_id UUID;
  service_row catalog.services%ROWTYPE;
  visit_end TIMESTAMPTZ := requested_starts_at;
  reservation_start TIMESTAMPTZ := requested_starts_at;
  reservation_end TIMESTAMPTZ := requested_starts_at;
  line_start TIMESTAMPTZ;
  line_end TIMESTAMPTZ;
  line_ordinal SMALLINT := 0;
  locked_service_count INTEGER;
  locked_qualification_count INTEGER;
BEGIN
  IF requested_service_ids IS NULL
    OR cardinality(requested_service_ids) = 0
    OR array_position(requested_service_ids, NULL) IS NOT NULL
    OR (
      SELECT count(DISTINCT requested.value)
      FROM unnest(requested_service_ids) AS requested(value)
    ) <> cardinality(requested_service_ids)
  THEN
    RAISE EXCEPTION 'At least one distinct non-null service is required.';
  END IF;

  PERFORM 1
    FROM business.people
    WHERE id = requested_person_id
      AND is_bookable
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Requested performer is not bookable.';
  END IF;

  PERFORM service.id
  FROM catalog.services AS service
  WHERE service.id = ANY(requested_service_ids)
    AND service.publication_status = 'approved'
  FOR SHARE OF service;
  GET DIAGNOSTICS locked_service_count = ROW_COUNT;

  PERFORM qualification.service_id
  FROM scheduling.person_services AS qualification
  WHERE qualification.person_id = requested_person_id
    AND qualification.service_id = ANY(requested_service_ids)
  FOR SHARE OF qualification;
  GET DIAGNOSTICS locked_qualification_count = ROW_COUNT;

  IF locked_service_count <> cardinality(requested_service_ids)
    OR locked_qualification_count <> cardinality(requested_service_ids)
  THEN
    RAISE EXCEPTION 'Every requested service must be approved and qualified for the performer.';
  END IF;

  FOREACH requested_service_id IN ARRAY requested_service_ids
  LOOP
    SELECT *
    INTO STRICT service_row
    FROM catalog.services
    WHERE id = requested_service_id
      AND publication_status = 'approved'
    FOR SHARE;

    line_start := visit_end;
    line_end := line_start + service_row.duration_minutes * INTERVAL '1 minute';
    reservation_start := least(
      reservation_start,
      line_start - service_row.buffer_before_minutes * INTERVAL '1 minute'
    );
    reservation_end := greatest(
      reservation_end,
      line_end + service_row.buffer_after_minutes * INTERVAL '1 minute'
    );
    visit_end := line_end;
  END LOOP;

  INSERT INTO scheduling.bookings (
    id,
    customer_id,
    person_id,
    starts_at,
    ends_at,
    reserved_from,
    reserved_until,
    status,
    customer_name_snapshot,
    phone_hash,
    phone_ciphertext
  ) VALUES (
    requested_booking_id,
    requested_customer_id,
    requested_person_id,
    requested_starts_at,
    visit_end,
    reservation_start,
    reservation_end,
    'confirmed',
    customer_name,
    customer_phone_hash,
    customer_phone_ciphertext
  );

  visit_end := requested_starts_at;
  FOREACH requested_service_id IN ARRAY requested_service_ids
  LOOP
    SELECT *
    INTO STRICT service_row
    FROM catalog.services
    WHERE id = requested_service_id
      AND publication_status = 'approved'
    FOR SHARE;

    line_ordinal := line_ordinal + 1;
    line_start := visit_end;
    line_end := line_start + service_row.duration_minutes * INTERVAL '1 minute';

    INSERT INTO scheduling.booking_services (
      booking_id,
      ordinal,
      service_id,
      quoted_price,
      service_starts_at,
      service_ends_at,
      buffer_before_minutes,
      buffer_after_minutes
    ) VALUES (
      requested_booking_id,
      line_ordinal,
      service_row.id,
      service_row.price,
      line_start,
      line_end,
      service_row.buffer_before_minutes,
      service_row.buffer_after_minutes
    );

    visit_end := line_end;
  END LOOP;

  RETURN requested_booking_id;
END;
$$;

CREATE TRIGGER trg_bookings_updated_at
  BEFORE UPDATE ON scheduling.bookings
  FOR EACH ROW EXECUTE FUNCTION business.set_updated_at();

CREATE TRIGGER trg_bookings_audit
  AFTER INSERT OR UPDATE OR DELETE ON scheduling.bookings
  FOR EACH ROW EXECUTE FUNCTION business.audit_row_change('scheduling.booking');

COMMENT ON FUNCTION scheduling.create_confirmed_booking(
  UUID, TIMESTAMPTZ, UUID[], UUID, TEXT, TEXT, TEXT, UUID
) IS
  'Creates a booking only after confirmation, atomically rechecking approval, common performer qualification, price snapshots, and overlap availability.';

-- Source: backend/supabase/schemas/40_engagement.sql
-- Foundational WhatsApp engagement state. Messaging follows automation core
-- in 50_automation.sql to resolve the conversation/run/message dependency.

CREATE TABLE engagement.customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name TEXT,
  whatsapp_id_hash TEXT UNIQUE,
  whatsapp_id_ciphertext TEXT,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (whatsapp_id_hash IS NULL) = (whatsapp_id_ciphertext IS NULL)
  )
);

CREATE TABLE engagement.verification_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL
    REFERENCES engagement.customers(id) ON DELETE CASCADE,
  destination_hash TEXT NOT NULL,
  destination_ciphertext TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'verified', 'expired', 'locked', 'failed')),
  attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  send_count SMALLINT NOT NULL DEFAULT 1 CHECK (send_count BETWEEN 1 AND 3),
  expires_at TIMESTAMPTZ NOT NULL,
  last_sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE engagement.conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL
    REFERENCES engagement.customers(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'resolved', 'failed', 'expired')),
  primary_intent TEXT,
  customer_language TEXT,
  resolution_status TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ
);

CREATE TABLE engagement.webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_event_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processed', 'failed')),
  payload JSONB NOT NULL DEFAULT '{}'
    CHECK (jsonb_typeof(payload) = 'object'),
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX verification_challenges_customer_idx
  ON engagement.verification_challenges (customer_id, created_at DESC);
CREATE INDEX conversations_customer_idx
  ON engagement.conversations (customer_id);
CREATE INDEX conversations_activity_idx
  ON engagement.conversations (last_activity_at);

CREATE TRIGGER trg_customers_updated_at
  BEFORE UPDATE ON engagement.customers
  FOR EACH ROW EXECUTE FUNCTION business.set_updated_at();
CREATE TRIGGER trg_webhook_events_updated_at
  BEFORE UPDATE ON engagement.webhook_events
  FOR EACH ROW EXECUTE FUNCTION business.set_updated_at();

-- Source: backend/supabase/schemas/50_automation.sql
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
      'verification', 'fallback', 'status', 'review_request'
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

-- Source: backend/supabase/schemas/60_knowledge.sql
-- Current desired state for approved business RAG content.

CREATE TABLE knowledge.documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_type TEXT NOT NULL CHECK (char_length(btrim(document_type)) > 0),
  service_id UUID REFERENCES catalog.services(id) ON DELETE SET NULL,
  person_id UUID REFERENCES business.people(id) ON DELETE SET NULL,
  source_content TEXT NOT NULL CHECK (char_length(btrim(source_content)) > 0),
  content_hash TEXT NOT NULL CHECK (char_length(btrim(content_hash)) > 0),
  publication_status TEXT NOT NULL DEFAULT 'draft'
    CHECK (publication_status IN ('draft', 'approved')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE knowledge.document_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL
    REFERENCES knowledge.documents(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL CHECK (ordinal > 0),
  content TEXT NOT NULL CHECK (char_length(btrim(content)) > 0),
  embedding extensions.vector(3072) NOT NULL,
  UNIQUE (document_id, ordinal)
);

CREATE INDEX knowledge_documents_service_idx
  ON knowledge.documents (service_id)
  WHERE service_id IS NOT NULL;
CREATE INDEX knowledge_documents_person_idx
  ON knowledge.documents (person_id)
  WHERE person_id IS NOT NULL;

CREATE VIEW knowledge.approved_chunks_v
WITH (security_invoker = true)
AS
SELECT
  chunk.id AS chunk_id,
  chunk.document_id,
  document.document_type,
  document.service_id,
  document.person_id,
  chunk.ordinal,
  chunk.content,
  chunk.embedding
FROM knowledge.document_chunks AS chunk
JOIN knowledge.documents AS document ON document.id = chunk.document_id
LEFT JOIN catalog.services AS service ON service.id = document.service_id
LEFT JOIN business.people AS person ON person.id = document.person_id
WHERE document.publication_status = 'approved'
  AND (
    document.service_id IS NULL
    OR service.publication_status = 'approved'
  )
  AND (
    document.person_id IS NULL
    OR person.is_bookable
  );

CREATE OR REPLACE FUNCTION knowledge.validate_approved_document()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
  target_document_id UUID;
  target_status TEXT;
BEGIN
  IF TG_TABLE_NAME = 'documents' THEN
    target_document_id := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN
    target_document_id := OLD.document_id;
  ELSE
    target_document_id := NEW.document_id;
  END IF;

  SELECT publication_status
  INTO target_status
  FROM knowledge.documents
  WHERE id = target_document_id;

  IF target_status = 'approved' AND NOT EXISTS (
    SELECT 1
    FROM knowledge.document_chunks
    WHERE document_id = target_document_id
  ) THEN
    RAISE EXCEPTION 'An approved knowledge document requires a complete chunk set.';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE CONSTRAINT TRIGGER trg_validate_approved_document
  AFTER INSERT OR UPDATE ON knowledge.documents
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION knowledge.validate_approved_document();

CREATE CONSTRAINT TRIGGER trg_validate_approved_document_chunks
  AFTER INSERT OR UPDATE OR DELETE ON knowledge.document_chunks
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION knowledge.validate_approved_document();

CREATE OR REPLACE FUNCTION knowledge.match_approved_chunks(
  query_embedding extensions.vector(3072),
  result_limit INTEGER DEFAULT 8,
  requested_service_id UUID DEFAULT NULL
)
RETURNS TABLE (
  chunk_id UUID,
  document_id UUID,
  service_id UUID,
  person_id UUID,
  content TEXT,
  distance DOUBLE PRECISION
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
  SELECT
    chunk.chunk_id,
    chunk.document_id,
    chunk.service_id,
    chunk.person_id,
    chunk.content,
    chunk.embedding OPERATOR(extensions.<=>) query_embedding AS distance
  FROM knowledge.approved_chunks_v AS chunk
  WHERE requested_service_id IS NULL
    OR chunk.service_id = requested_service_id
  ORDER BY chunk.embedding OPERATOR(extensions.<=>) query_embedding
  LIMIT greatest(least(result_limit, 100), 1);
$$;

CREATE TRIGGER trg_knowledge_documents_updated_at
  BEFORE UPDATE ON knowledge.documents
  FOR EACH ROW EXECUTE FUNCTION business.set_updated_at();

CREATE TRIGGER trg_knowledge_documents_audit
  AFTER INSERT OR UPDATE OR DELETE ON knowledge.documents
  FOR EACH ROW EXECUTE FUNCTION business.audit_row_change('knowledge.document');

COMMENT ON VIEW knowledge.approved_chunks_v IS
  'The only runtime RAG source; includes approved documents linked only to approved services or bookable people.';

-- Source: backend/supabase/schemas/70_clinical.sql
-- Optional clinic-only structured rules. Non-clinical deployments omit this
-- file from schema_paths and omit the corresponding migration.

CREATE TABLE clinical.service_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id UUID NOT NULL
    REFERENCES catalog.services(id) ON DELETE CASCADE,
  rule_type TEXT NOT NULL CHECK (
    rule_type IN (
      'preparation', 'eligibility', 'restriction', 'aftercare', 'warning'
    )
  ),
  rule_text TEXT,
  rule_data JSONB NOT NULL DEFAULT '{}'
    CHECK (jsonb_typeof(rule_data) = 'object'),
  publication_status TEXT NOT NULL DEFAULT 'draft'
    CHECK (publication_status IN ('draft', 'approved')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    NULLIF(btrim(rule_text), '') IS NOT NULL
    OR rule_data <> '{}'::JSONB
  )
);

CREATE INDEX clinical_service_rules_service_idx
  ON clinical.service_rules (service_id);

CREATE VIEW clinical.approved_service_rules_v
WITH (security_invoker = true)
AS
SELECT
  rule.id AS rule_id,
  rule.service_id,
  rule.rule_type,
  rule.rule_text,
  rule.rule_data
FROM clinical.service_rules AS rule
JOIN catalog.services AS service ON service.id = rule.service_id
WHERE rule.publication_status = 'approved'
  AND service.publication_status = 'approved';

CREATE TRIGGER trg_clinical_rules_updated_at
  BEFORE UPDATE ON clinical.service_rules
  FOR EACH ROW EXECUTE FUNCTION business.set_updated_at();

CREATE TRIGGER trg_clinical_rules_audit
  AFTER INSERT OR UPDATE OR DELETE ON clinical.service_rules
  FOR EACH ROW EXECUTE FUNCTION business.audit_row_change(
    'clinical.service_rule'
  );

COMMENT ON SCHEMA clinical IS
  'Optional clinic-only module; omit this migration in non-clinical product templates.';

-- Source: backend/supabase/schemas/90_security.sql
-- Server-only domain security. Browser policies remain dormant until a future
-- reviewed schema/table grant deliberately exposes a management API surface.

ALTER TABLE business.profile ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.people ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalog.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalog.services ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalog.promotions ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalog.promotion_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalog.service_components ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduling.opening_hours ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduling.closures ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduling.person_working_hours ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduling.person_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduling.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduling.booking_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE engagement.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE engagement.verification_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE engagement.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE engagement.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE engagement.webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE engagement.notification_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE automation.service_request_sets ENABLE ROW LEVEL SECURITY;
ALTER TABLE automation.service_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE automation.ai_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge.document_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinical.service_rules ENABLE ROW LEVEL SECURITY;

CREATE POLICY dashboard_manage_categories
  ON catalog.categories
  FOR ALL TO authenticated
  USING ((SELECT business.is_dashboard_user()))
  WITH CHECK ((SELECT business.is_dashboard_user()));
CREATE POLICY dashboard_manage_services
  ON catalog.services
  FOR ALL TO authenticated
  USING ((SELECT business.is_dashboard_user()))
  WITH CHECK ((SELECT business.is_dashboard_user()));
CREATE POLICY dashboard_manage_promotions
  ON catalog.promotions
  FOR ALL TO authenticated
  USING ((SELECT business.is_dashboard_user()))
  WITH CHECK ((SELECT business.is_dashboard_user()));
CREATE POLICY dashboard_manage_promotion_services
  ON catalog.promotion_services
  FOR ALL TO authenticated
  USING ((SELECT business.is_dashboard_user()))
  WITH CHECK ((SELECT business.is_dashboard_user()));
CREATE POLICY dashboard_manage_service_components
  ON catalog.service_components
  FOR ALL TO authenticated
  USING ((SELECT business.is_dashboard_user()))
  WITH CHECK ((SELECT business.is_dashboard_user()));
CREATE POLICY dashboard_manage_knowledge_documents
  ON knowledge.documents
  FOR ALL TO authenticated
  USING ((SELECT business.is_dashboard_user()))
  WITH CHECK ((SELECT business.is_dashboard_user()));
CREATE POLICY dashboard_manage_knowledge_chunks
  ON knowledge.document_chunks
  FOR ALL TO authenticated
  USING ((SELECT business.is_dashboard_user()))
  WITH CHECK ((SELECT business.is_dashboard_user()));
CREATE POLICY dashboard_manage_clinical_rules
  ON clinical.service_rules
  FOR ALL TO authenticated
  USING ((SELECT business.is_dashboard_user()))
  WITH CHECK ((SELECT business.is_dashboard_user()));

REVOKE ALL ON SCHEMA business, catalog, scheduling, engagement, automation,
  knowledge, clinical
  FROM PUBLIC, anon, authenticated;

REVOKE ALL ON ALL TABLES IN SCHEMA business, catalog, scheduling, engagement,
  automation, knowledge, clinical
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA business, catalog, scheduling, engagement,
  automation, knowledge, clinical
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA business, catalog, scheduling,
  engagement, automation, knowledge, clinical
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION business.is_dashboard_user()
  TO authenticated;

GRANT USAGE ON SCHEMA business, catalog, scheduling, engagement, automation,
  knowledge, clinical
  TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON ALL TABLES IN SCHEMA business, catalog, scheduling, engagement, automation,
  knowledge, clinical
  TO service_role;
REVOKE UPDATE, DELETE ON business.audit_events FROM service_role;
GRANT USAGE, SELECT
  ON ALL SEQUENCES IN SCHEMA business, catalog, scheduling, engagement,
  automation, knowledge, clinical
  TO service_role;
GRANT EXECUTE
  ON ALL FUNCTIONS IN SCHEMA business, catalog, scheduling, engagement,
  automation, knowledge, clinical
  TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA business
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA catalog
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA scheduling
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA engagement
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA automation
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA knowledge
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA clinical
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA business
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA catalog
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA scheduling
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA engagement
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA automation
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA knowledge
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA clinical
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA business
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA catalog
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA scheduling
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA engagement
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA automation
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA knowledge
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA clinical
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA business
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA catalog
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA scheduling
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA engagement
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA automation
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA knowledge
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA clinical
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA business
  GRANT USAGE, SELECT ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA catalog
  GRANT USAGE, SELECT ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA scheduling
  GRANT USAGE, SELECT ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA engagement
  GRANT USAGE, SELECT ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA automation
  GRANT USAGE, SELECT ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA knowledge
  GRANT USAGE, SELECT ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA clinical
  GRANT USAGE, SELECT ON SEQUENCES TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA business
  GRANT EXECUTE ON FUNCTIONS TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA catalog
  GRANT EXECUTE ON FUNCTIONS TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA scheduling
  GRANT EXECUTE ON FUNCTIONS TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA engagement
  GRANT EXECUTE ON FUNCTIONS TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA automation
  GRANT EXECUTE ON FUNCTIONS TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA knowledge
  GRANT EXECUTE ON FUNCTIONS TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA clinical
  GRANT EXECUTE ON FUNCTIONS TO service_role;
