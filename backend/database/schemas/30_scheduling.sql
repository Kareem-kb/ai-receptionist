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
