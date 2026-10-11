-- Run after `supabase db reset --local`:
-- psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 \
--   -f supabase/tests/database_refactor_acceptance.sql

BEGIN;

DO $$
DECLARE
  actual_columns TEXT[];
  approved_count INTEGER;
  discovery_count INTEGER;
  test_booking_id UUID;
  snapshot_price NUMERIC(12,2);
  cleanup_result JSONB;
BEGIN
  IF (
    SELECT count(*)
    FROM pg_class AS relation
    JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname IN (
      'business', 'catalog', 'scheduling', 'engagement',
      'automation', 'clinical'
    )
      AND relation.relkind = 'r'
  ) <> 25 THEN
    RAISE EXCEPTION 'Expected 25 application domain tables.';
  END IF;

  IF (SELECT count(*) FROM business.profile) <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one business profile.';
  END IF;

  BEGIN
    UPDATE business.audit_events
    SET action = action
    WHERE id = (SELECT min(id) FROM business.audit_events);
    RAISE EXCEPTION 'Audit-event mutation was unexpectedly accepted.';
  EXCEPTION
    WHEN object_not_in_prerequisite_state THEN NULL;
  END;

  BEGIN
    INSERT INTO business.profile (
      id,
      business_type,
      name,
      currency,
      default_language,
      timezone,
      booking_horizon_days,
      slot_interval_minutes
    ) VALUES (2, 'clinic', 'Invalid second business', 'EUR', 'en', 'UTC', 30, 15);
    RAISE EXCEPTION 'Second business profile was unexpectedly accepted.';
  EXCEPTION
    WHEN check_violation THEN NULL;
  END;

  SELECT array_agg(column_name::TEXT ORDER BY ordinal_position)
  INTO actual_columns
  FROM information_schema.columns
  WHERE table_schema = 'catalog'
    AND table_name = 'service_discovery_v';

  IF actual_columns IS DISTINCT FROM ARRAY[
    'service_id', 'title', 'category_name', 'keywords'
  ]::TEXT[] THEN
    RAISE EXCEPTION
      'Compact discovery columns are wrong: %',
      actual_columns;
  END IF;

  SELECT count(*)
  INTO approved_count
  FROM catalog.services
  WHERE publication_status = 'approved';

  SELECT count(*)
  INTO discovery_count
  FROM catalog.service_discovery_v;

  IF discovery_count <> approved_count THEN
    RAISE EXCEPTION
      'Discovery completeness mismatch: approved %, discovered %',
      approved_count,
      discovery_count;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM catalog.service_discovery_v
    WHERE service_id = '40000000-0000-4000-8000-000000000311'
  ) THEN
    RAISE EXCEPTION 'Draft service is visible in compact discovery.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM catalog.service_discovery_v
    WHERE service_id = '40000000-0000-4000-8000-000000000303'
      AND keywords @> ARRAY['استشارة أطفال']
  ) THEN
    RAISE EXCEPTION 'Multilingual service keyword is unavailable.';
  END IF;

  BEGIN
    INSERT INTO catalog.services (
      id,
      category_id,
      title,
      price,
      duration_minutes,
      publication_status
    ) VALUES (
      '00000000-0000-4000-8000-00000000f001',
      '30000000-0000-4000-8000-000000000201',
      'Invalid status service',
      1,
      15,
      'published'
    );
    RAISE EXCEPTION 'Third publication status was unexpectedly accepted.';
  EXCEPTION
    WHEN check_violation THEN NULL;
  END;

  BEGIN
    UPDATE catalog.promotions
    SET publication_status = 'published'
    WHERE id = '50000000-0000-4000-8000-000000000401';
    RAISE EXCEPTION 'Third promotion status was unexpectedly accepted.';
  EXCEPTION
    WHEN check_violation THEN NULL;
  END;

  BEGIN
    UPDATE clinical.service_rules
    SET publication_status = 'published'
    WHERE id = '60000000-0000-4000-8000-000000000a01';
    RAISE EXCEPTION 'Third clinical status was unexpectedly accepted.';
  EXCEPTION
    WHEN check_violation THEN NULL;
  END;

  PERFORM set_config(
    'request.jwt.claim.sub',
    '10000000-0000-4000-8000-000000000001',
    true
  );
  IF NOT business.is_dashboard_user() THEN
    RAISE EXCEPTION 'Linked auth user was not recognized as a dashboard user.';
  END IF;

  PERFORM set_config(
    'request.jwt.claim.sub',
    '00000000-0000-4000-8000-00000000ffff',
    true
  );
  IF business.is_dashboard_user() THEN
    RAISE EXCEPTION 'Unlinked auth user was granted dashboard identity.';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', '', true);

  IF has_schema_privilege('authenticated', 'catalog', 'USAGE')
    OR has_table_privilege(
      'authenticated',
      'catalog.service_discovery_v',
      'SELECT'
    )
    OR has_schema_privilege('anon', 'catalog', 'USAGE')
  THEN
    RAISE EXCEPTION 'Browser roles can access an internal domain schema.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_class AS relation
    JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname IN (
      'business', 'catalog', 'scheduling', 'engagement',
      'automation', 'clinical'
    )
      AND relation.relkind = 'r'
      AND NOT relation.relrowsecurity
  ) THEN
    RAISE EXCEPTION 'At least one domain table does not have RLS enabled.';
  END IF;

  IF (
    SELECT count(*)
    FROM (
      SELECT person.id
      FROM business.people AS person
      JOIN scheduling.person_services AS qualification
        ON qualification.person_id = person.id
      WHERE person.is_bookable
      GROUP BY person.id
      HAVING count(DISTINCT qualification.service_id) >= 1
    ) AS qualified_people
  ) <> 4 THEN
    RAISE EXCEPTION 'Expected four bookable doctors with service qualifications.';
  END IF;

  INSERT INTO engagement.customers (id, display_name) VALUES (
    '80000000-0000-4000-8000-000000000501',
    'Acceptance Test Customer'
  );

  INSERT INTO engagement.conversations (
    id,
    customer_id,
    status,
    started_at,
    last_activity_at
  ) VALUES (
    'a0000000-0000-4000-8000-000000000601',
    '80000000-0000-4000-8000-000000000501',
    'open',
    now(),
    now()
  );

  test_booking_id := scheduling.create_confirmed_booking(
    '20000000-0000-4000-8000-000000000101',
    '2030-02-01 09:00:00+00',
    ARRAY[
      '40000000-0000-4000-8000-000000000301',
      '40000000-0000-4000-8000-000000000302'
    ]::UUID[],
    '80000000-0000-4000-8000-000000000501',
    'Sample Customer',
    NULL,
    NULL,
    '00000000-0000-4000-8000-000000000811'
  );

  IF test_booking_id <> '00000000-0000-4000-8000-000000000811'
    OR (
      SELECT count(*)
      FROM scheduling.booking_services
      WHERE booking_id = test_booking_id
    ) <> 2
  THEN
    RAISE EXCEPTION 'Two-service confirmed booking was not created correctly.';
  END IF;

  BEGIN
    PERFORM scheduling.create_confirmed_booking(
      '20000000-0000-4000-8000-000000000101',
      '2030-02-01 09:15:00+00',
      ARRAY['40000000-0000-4000-8000-000000000301']::UUID[],
      NULL,
      NULL,
      NULL,
      NULL,
      '00000000-0000-4000-8000-000000000812'
    );
    RAISE EXCEPTION 'Same-performer overlap was unexpectedly accepted.';
  EXCEPTION
    WHEN exclusion_violation THEN NULL;
  END;

  PERFORM scheduling.create_confirmed_booking(
    '20000000-0000-4000-8000-000000000102',
    '2030-02-01 09:00:00+00',
    ARRAY['40000000-0000-4000-8000-000000000303']::UUID[],
    NULL,
    NULL,
    NULL,
    NULL,
    '00000000-0000-4000-8000-000000000813'
  );

  PERFORM scheduling.create_confirmed_booking(
    '20000000-0000-4000-8000-000000000101',
    '2030-02-01 11:00:00+00',
    ARRAY['40000000-0000-4000-8000-000000000301']::UUID[],
    NULL,
    NULL,
    NULL,
    NULL,
    '00000000-0000-4000-8000-000000000814'
  );

  SELECT quoted_price
  INTO snapshot_price
  FROM scheduling.booking_services
  WHERE booking_id = test_booking_id
    AND ordinal = 1;

  UPDATE catalog.services
  SET price = price + 10
  WHERE id = '40000000-0000-4000-8000-000000000301';

  IF (
    SELECT quoted_price
    FROM scheduling.booking_services
    WHERE booking_id = test_booking_id
      AND ordinal = 1
  ) <> snapshot_price THEN
    RAISE EXCEPTION 'Booking price snapshot changed with current service price.';
  END IF;

  INSERT INTO clinical.service_rules (
    id,
    service_id,
    rule_type,
    rule_text,
    publication_status
  ) VALUES (
    '60000000-0000-4000-8000-00000000fa02',
    '40000000-0000-4000-8000-000000000308',
    'preparation',
    'Draft acceptance-test rule.',
    'draft'
  );

  IF EXISTS (
    SELECT 1
    FROM clinical.approved_service_rules_v
    WHERE rule_id = '60000000-0000-4000-8000-00000000fa02'
  ) OR NOT EXISTS (
    SELECT 1
    FROM clinical.approved_service_rules_v
    WHERE rule_id = '60000000-0000-4000-8000-000000000a01'
  ) THEN
    RAISE EXCEPTION 'Approved-only clinical-rule filtering is incorrect.';
  END IF;

  INSERT INTO automation.service_request_sets (
    id,
    conversation_id,
    status,
    created_at,
    expires_at,
    completed_at
  ) VALUES
    (
      '00000000-0000-4000-8000-00000000b001',
      'a0000000-0000-4000-8000-000000000601',
      'completed',
      '2024-01-01 00:00:00+00',
      '2024-01-02 00:00:00+00',
      '2024-01-02 00:00:00+00'
    ),
    (
      '00000000-0000-4000-8000-00000000b002',
      'a0000000-0000-4000-8000-000000000601',
      'completed',
      '2026-01-01 00:00:00+00',
      '2026-01-02 00:00:00+00',
      '2026-01-02 00:00:00+00'
    );

  INSERT INTO automation.ai_runs (
    id,
    status,
    started_at,
    completed_at
  ) VALUES
    (
      '00000000-0000-4000-8000-00000000b011',
      'failed',
      '2024-01-01 00:00:00+00',
      '2024-01-01 00:01:00+00'
    ),
    (
      '00000000-0000-4000-8000-00000000b012',
      'succeeded',
      '2026-01-01 00:00:00+00',
      '2026-01-01 00:01:00+00'
    ),
    (
      '00000000-0000-4000-8000-00000000b013',
      'running',
      '2024-01-01 00:00:00+00',
      NULL
    );

  cleanup_result := automation.delete_expired_operational_data(
    '2026-07-25 00:00:00+00',
    100
  );

  IF cleanup_result->>'deleted_request_sets' <> '1'
    OR cleanup_result->>'deleted_ai_runs' <> '1'
    OR EXISTS (
      SELECT 1 FROM automation.service_request_sets
      WHERE id = '00000000-0000-4000-8000-00000000b001'
    )
    OR EXISTS (
      SELECT 1 FROM automation.ai_runs
      WHERE id = '00000000-0000-4000-8000-00000000b011'
    )
    OR NOT EXISTS (
      SELECT 1 FROM automation.ai_runs
      WHERE id = '00000000-0000-4000-8000-00000000b013'
    )
  THEN
    RAISE EXCEPTION 'One-year operational retention behavior is incorrect: %',
      cleanup_result;
  END IF;

  INSERT INTO engagement.messages (
    id,
    direction,
    purpose,
    status,
    created_at,
    updated_at
  ) VALUES
    (
      '00000000-0000-4000-8000-00000000b021',
      'inbound',
      'customer_message',
      'processed',
      '2026-03-24 00:00:00+00',
      '2026-03-24 00:00:00+00'
    ),
    (
      '00000000-0000-4000-8000-00000000b022',
      'inbound',
      'customer_message',
      'processed',
      '2026-03-26 00:00:00+00',
      '2026-03-26 00:00:00+00'
    );

  IF NOT EXISTS (
    SELECT 1
    FROM engagement.whatsapp_message_retention_candidates(
      '2026-07-25 00:00:00+00',
      100
    )
    WHERE message_id = '00000000-0000-4000-8000-00000000b021'
  ) OR EXISTS (
    SELECT 1
    FROM engagement.whatsapp_message_retention_candidates(
      '2026-07-25 00:00:00+00',
      100
    )
    WHERE message_id = '00000000-0000-4000-8000-00000000b022'
  ) THEN
    RAISE EXCEPTION 'Four-calendar-month WhatsApp cutoff is incorrect.';
  END IF;

  -- Human handoff lifecycle: one open handoff per conversation, valid state
  -- transitions, and a reason on close.
  INSERT INTO engagement.conversations (
    id,
    customer_id,
    status,
    started_at,
    last_activity_at
  ) VALUES (
    'a0000000-0000-4000-8000-000000000602',
    '80000000-0000-4000-8000-000000000501',
    'open',
    now(),
    now()
  );

  INSERT INTO engagement.handoffs (
    id,
    conversation_id,
    customer_id,
    channel,
    status
  ) VALUES (
    '00000000-0000-4000-8000-00000000c001',
    'a0000000-0000-4000-8000-000000000601',
    '80000000-0000-4000-8000-000000000501',
    'whatsapp',
    'queued'
  );

  BEGIN
    INSERT INTO engagement.handoffs (
      conversation_id,
      customer_id,
      channel
    ) VALUES (
      'a0000000-0000-4000-8000-000000000601',
      '80000000-0000-4000-8000-000000000501',
      'whatsapp'
    );
    RAISE EXCEPTION 'A second open handoff for one conversation was unexpectedly accepted.';
  EXCEPTION
    WHEN unique_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO engagement.handoffs (
      conversation_id,
      customer_id,
      channel,
      status,
      assigned_person_id
    ) VALUES (
      'a0000000-0000-4000-8000-000000000602',
      '80000000-0000-4000-8000-000000000501',
      'whatsapp',
      'claimed',
      NULL
    );
    RAISE EXCEPTION 'A claimed handoff without an assignee was unexpectedly accepted.';
  EXCEPTION
    WHEN check_violation THEN NULL;
  END;

  UPDATE engagement.handoffs
  SET status = 'closed',
      closed_at = now(),
      close_reason = 'agent_ended'
  WHERE id = '00000000-0000-4000-8000-00000000c001';

  IF NOT EXISTS (
    SELECT 1
    FROM engagement.handoffs
    WHERE id = '00000000-0000-4000-8000-00000000c001'
      AND status = 'closed'
      AND close_reason = 'agent_ended'
  ) THEN
    RAISE EXCEPTION 'Closing a handoff with a reason did not persist.';
  END IF;
END
$$;

DO $$
DECLARE
  required_index TEXT;
  missing_foreign_keys TEXT;
BEGIN
  SELECT string_agg(
    format('%I.%I', namespace.nspname, foreign_key.conname),
    ', '
    ORDER BY namespace.nspname, foreign_key.conname
  )
  INTO missing_foreign_keys
  FROM pg_constraint AS foreign_key
  JOIN pg_class AS relation ON relation.oid = foreign_key.conrelid
  JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
  WHERE foreign_key.contype = 'f'
    AND namespace.nspname IN (
      'business', 'catalog', 'scheduling', 'engagement',
      'automation', 'clinical'
    )
    AND NOT EXISTS (
      SELECT 1
      FROM pg_index AS index_definition
      WHERE index_definition.indrelid = foreign_key.conrelid
        AND index_definition.indisvalid
        AND index_definition.indisready
        AND ARRAY(
          SELECT indexed_column.attnum
          FROM unnest(index_definition.indkey::SMALLINT[])
            WITH ORDINALITY AS indexed_column(attnum, ordinal)
          WHERE indexed_column.ordinal <= cardinality(foreign_key.conkey)
          ORDER BY indexed_column.ordinal
        ) = foreign_key.conkey
    );

  IF missing_foreign_keys IS NOT NULL THEN
    RAISE EXCEPTION
      'Foreign keys without supporting leading-column indexes: %',
      missing_foreign_keys;
  END IF;

  FOREACH required_index IN ARRAY ARRAY[
    'business.audit_events_entity_record_created_idx',
    'catalog.services_category_idx',
    'catalog.promotion_services_service_idx',
    'scheduling.person_services_service_idx',
    'scheduling.bookings_confirmed_person_starts_idx',
    'scheduling.booking_services_service_idx',
    'engagement.messages_conversation_created_idx',
    'engagement.messages_retention_idx',
    'engagement.handoffs_one_open_per_conversation_idx',
    'engagement.handoffs_queue_idx',
    'engagement.handoffs_assignee_idx',
    'engagement.handoffs_retention_idx',
    'engagement.handoffs_customer_idx',
    'engagement.handoffs_source_message_idx',
    'automation.request_sets_retention_idx',
    'automation.ai_runs_retention_idx',
    'clinical.clinical_service_rules_service_idx'
  ]
  LOOP
    IF to_regclass(required_index) IS NULL THEN
      RAISE EXCEPTION 'Required index is missing: %', required_index;
    END IF;
  END LOOP;
END
$$;

ROLLBACK;
