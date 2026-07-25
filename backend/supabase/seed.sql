-- Deterministic, sanitized development data for the simplified database.
-- Fixed UUIDs make relationships reviewable. Re-running this file is safe:
-- immutable examples use ON CONFLICT DO NOTHING and the singleton profile only
-- updates when its maintained values differ.

BEGIN;

SELECT set_config('app.suppress_audit', 'on', true);

INSERT INTO auth.users (
  instance_id,
  id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  raw_app_meta_data,
  raw_user_meta_data,
  created_at,
  updated_at,
  confirmation_token,
  email_change,
  email_change_token_new,
  recovery_token
) VALUES (
  '00000000-0000-0000-0000-000000000000',
  '00000000-0000-0000-0000-00000000a001',
  'authenticated',
  'authenticated',
  'manager@example.test',
  '',
  '2026-01-01 00:00:00+00',
  '{"provider":"email","providers":["email"]}'::JSONB,
  '{}'::JSONB,
  '2026-01-01 00:00:00+00',
  '2026-01-01 00:00:00+00',
  '',
  '',
  '',
  ''
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO business.profile (
  id,
  business_type,
  name,
  currency,
  default_language,
  timezone,
  address_text,
  parking_text,
  booking_horizon_days,
  slot_interval_minutes,
  updated_at
) VALUES (
  1,
  'clinic',
  'Example Care Center',
  'EUR',
  'en',
  'Europe/Vilnius',
  'Example District',
  'Visitor parking is available.',
  120,
  15,
  '2026-01-01 00:00:00+00'
)
ON CONFLICT (id) DO UPDATE
SET business_type = EXCLUDED.business_type,
    name = EXCLUDED.name,
    currency = EXCLUDED.currency,
    default_language = EXCLUDED.default_language,
    timezone = EXCLUDED.timezone,
    phone = NULL,
    whatsapp_account_id = NULL,
    address_text = EXCLUDED.address_text,
    map_url = NULL,
    parking_text = EXCLUDED.parking_text,
    booking_horizon_days = EXCLUDED.booking_horizon_days,
    slot_interval_minutes = EXCLUDED.slot_interval_minutes,
    updated_at = EXCLUDED.updated_at
WHERE (
  business.profile.business_type,
  business.profile.name,
  business.profile.currency,
  business.profile.default_language,
  business.profile.timezone,
  business.profile.phone,
  business.profile.whatsapp_account_id,
  business.profile.address_text,
  business.profile.map_url,
  business.profile.parking_text,
  business.profile.booking_horizon_days,
  business.profile.slot_interval_minutes,
  business.profile.updated_at
) IS DISTINCT FROM (
  EXCLUDED.business_type,
  EXCLUDED.name,
  EXCLUDED.currency,
  EXCLUDED.default_language,
  EXCLUDED.timezone,
  NULL,
  NULL,
  EXCLUDED.address_text,
  NULL,
  EXCLUDED.parking_text,
  EXCLUDED.booking_horizon_days,
  EXCLUDED.slot_interval_minutes,
  EXCLUDED.updated_at
);

INSERT INTO business.people (
  id,
  auth_user_id,
  person_type,
  display_name,
  description,
  spoken_languages,
  is_bookable,
  professional_data,
  created_at,
  updated_at
) VALUES
  (
    '00000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-00000000a001',
    'administrator',
    'Sample Manager',
    'Sanitized dashboard user.',
    ARRAY['English'],
    false,
    '{}'::JSONB,
    '2026-01-01 00:00:00+00',
    '2026-01-01 00:00:00+00'
  ),
  (
    '00000000-0000-0000-0000-000000000101',
    NULL,
    'doctor',
    'Dr. Rowan Example',
    'General-care sample performer.',
    ARRAY['English', 'Arabic'],
    true,
    '{"specialty":"General Care"}'::JSONB,
    '2026-01-01 00:00:00+00',
    '2026-01-01 00:00:00+00'
  ),
  (
    '00000000-0000-0000-0000-000000000102',
    NULL,
    'doctor',
    'Dr. Morgan Example',
    'Second sample performer for concurrency checks.',
    ARRAY['English'],
    true,
    '{"specialty":"General Care"}'::JSONB,
    '2026-01-01 00:00:00+00',
    '2026-01-01 00:00:00+00'
  ),
  (
    '00000000-0000-0000-0000-000000000103',
    NULL,
    'lab_technician',
    'Sample Laboratory Performer',
    'Laboratory sample performer.',
    ARRAY['English'],
    true,
    '{}'::JSONB,
    '2026-01-01 00:00:00+00',
    '2026-01-01 00:00:00+00'
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO catalog.categories (id, name, created_at, updated_at) VALUES
  (
    '00000000-0000-0000-0000-000000000201',
    'General Care',
    '2026-01-01 00:00:00+00',
    '2026-01-01 00:00:00+00'
  ),
  (
    '00000000-0000-0000-0000-000000000202',
    'Sample Laboratory',
    '2026-01-01 00:00:00+00',
    '2026-01-01 00:00:00+00'
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO catalog.services (
  id,
  category_id,
  title,
  description,
  keywords,
  price,
  duration_minutes,
  buffer_before_minutes,
  buffer_after_minutes,
  publication_status,
  created_at,
  updated_at
) VALUES
  (
    '00000000-0000-0000-0000-000000000301',
    '00000000-0000-0000-0000-000000000201',
    'General Consultation',
    'A standard general-care consultation.',
    ARRAY['consultation', 'checkup', 'استشارة'],
    60.00,
    30,
    5,
    0,
    'approved',
    '2026-01-01 00:00:00+00',
    '2026-01-01 00:00:00+00'
  ),
  (
    '00000000-0000-0000-0000-000000000302',
    '00000000-0000-0000-0000-000000000202',
    'Complete Blood Count',
    'A routine complete blood count.',
    ARRAY['CBC', 'blood count', 'تحليل دم'],
    25.00,
    15,
    0,
    0,
    'approved',
    '2026-01-01 00:00:00+00',
    '2026-01-01 00:00:00+00'
  ),
  (
    '00000000-0000-0000-0000-000000000303',
    '00000000-0000-0000-0000-000000000201',
    'Wellness Review',
    'A structured wellness review.',
    ARRAY['wellness', 'preventive review'],
    80.00,
    45,
    0,
    10,
    'approved',
    '2026-01-01 00:00:00+00',
    '2026-01-01 00:00:00+00'
  ),
  (
    '00000000-0000-0000-0000-000000000304',
    '00000000-0000-0000-0000-000000000201',
    'Draft Future Service',
    'This draft must never appear in AI-facing interfaces.',
    ARRAY['draft-only'],
    10.00,
    15,
    0,
    0,
    'draft',
    '2026-01-01 00:00:00+00',
    '2026-01-01 00:00:00+00'
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO scheduling.person_services (person_id, service_id) VALUES
  ('00000000-0000-0000-0000-000000000101', '00000000-0000-0000-0000-000000000301'),
  ('00000000-0000-0000-0000-000000000101', '00000000-0000-0000-0000-000000000302'),
  ('00000000-0000-0000-0000-000000000101', '00000000-0000-0000-0000-000000000303'),
  ('00000000-0000-0000-0000-000000000102', '00000000-0000-0000-0000-000000000301'),
  ('00000000-0000-0000-0000-000000000102', '00000000-0000-0000-0000-000000000302'),
  ('00000000-0000-0000-0000-000000000102', '00000000-0000-0000-0000-000000000303'),
  ('00000000-0000-0000-0000-000000000103', '00000000-0000-0000-0000-000000000302')
ON CONFLICT DO NOTHING;

DELETE FROM scheduling.opening_hours;

INSERT INTO scheduling.opening_hours (day_of_week, start_local, end_local)
SELECT days.day_of_week, TIME '09:00', TIME '17:00'
FROM generate_series(1, 5) AS days(day_of_week)
ON CONFLICT DO NOTHING;

DELETE FROM scheduling.person_working_hours;

INSERT INTO scheduling.person_working_hours (
  person_id,
  day_of_week,
  start_local,
  end_local
)
SELECT
  person.id,
  days.day_of_week,
  TIME '09:00',
  TIME '17:00'
FROM business.people AS person
CROSS JOIN generate_series(1, 5) AS days(day_of_week)
WHERE person.is_bookable
ON CONFLICT DO NOTHING;

INSERT INTO catalog.promotions (
  id,
  title,
  description,
  discount_type,
  discount_value,
  starts_at,
  ends_at,
  publication_status,
  created_at,
  updated_at
) VALUES (
  '00000000-0000-0000-0000-000000000401',
  'Sample Wellness Promotion',
  'Ten percent off selected services.',
  'percentage',
  10.00,
  '2026-01-01 00:00:00+00',
  '2030-12-31 23:59:59+00',
  'approved',
  '2026-01-01 00:00:00+00',
  '2026-01-01 00:00:00+00'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO catalog.promotion_services (promotion_id, service_id) VALUES
  ('00000000-0000-0000-0000-000000000401', '00000000-0000-0000-0000-000000000301'),
  ('00000000-0000-0000-0000-000000000401', '00000000-0000-0000-0000-000000000303')
ON CONFLICT DO NOTHING;

INSERT INTO engagement.customers (
  id,
  display_name,
  created_at,
  updated_at
) VALUES (
  '00000000-0000-0000-0000-000000000501',
  'Sample Customer',
  '2026-01-01 00:00:00+00',
  '2026-01-01 00:00:00+00'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO engagement.conversations (
  id,
  customer_id,
  status,
  customer_language,
  started_at,
  last_activity_at
) VALUES (
  '00000000-0000-0000-0000-000000000601',
  '00000000-0000-0000-0000-000000000501',
  'resolved',
  'en',
  '2026-01-01 09:00:00+00',
  '2026-01-01 09:05:00+00'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO automation.service_request_sets (
  id,
  conversation_id,
  customer_language,
  status,
  created_at,
  expires_at,
  completed_at
) VALUES (
  '00000000-0000-0000-0000-000000000701',
  '00000000-0000-0000-0000-000000000601',
  'en',
  'completed',
  '2026-01-01 09:00:00+00',
  '2026-01-01 09:30:00+00',
  '2026-01-01 09:05:00+00'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO automation.service_requests (
  id,
  request_set_id,
  ordinal,
  mention_text,
  match_status,
  selected_service_id,
  selected_at
) VALUES
  (
    '00000000-0000-0000-0000-000000000711',
    '00000000-0000-0000-0000-000000000701',
    1,
    'consultation',
    'resolved',
    '00000000-0000-0000-0000-000000000301',
    '2026-01-01 09:01:00+00'
  ),
  (
    '00000000-0000-0000-0000-000000000712',
    '00000000-0000-0000-0000-000000000701',
    2,
    'CBC',
    'resolved',
    '00000000-0000-0000-0000-000000000302',
    '2026-01-01 09:02:00+00'
  ),
  (
    '00000000-0000-0000-0000-000000000713',
    '00000000-0000-0000-0000-000000000701',
    3,
    'wellness review',
    'resolved',
    '00000000-0000-0000-0000-000000000303',
    '2026-01-01 09:03:00+00'
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO automation.ai_runs (
  id,
  conversation_id,
  status,
  model_name,
  input_payload,
  output_payload,
  tool_calls,
  input_tokens,
  output_tokens,
  started_at,
  completed_at
) VALUES (
  '00000000-0000-0000-0000-000000000721',
  '00000000-0000-0000-0000-000000000601',
  'succeeded',
  'sample-model',
  '{"request_count":3}'::JSONB,
  '{"resolved_count":3}'::JSONB,
  '[]'::JSONB,
  10,
  5,
  '2026-01-01 09:00:00+00',
  '2026-01-01 09:05:00+00'
)
ON CONFLICT (id) DO NOTHING;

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
  created_at,
  updated_at
) VALUES (
  '00000000-0000-0000-0000-000000000801',
  '00000000-0000-0000-0000-000000000501',
  '00000000-0000-0000-0000-000000000101',
  '2030-01-15 09:00:00+00',
  '2030-01-15 10:30:00+00',
  '2030-01-15 08:55:00+00',
  '2030-01-15 10:40:00+00',
  'confirmed',
  'Sample Customer',
  '2026-01-01 09:05:00+00',
  '2026-01-01 09:05:00+00'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO scheduling.booking_services (
  booking_id,
  ordinal,
  service_id,
  quoted_price,
  service_starts_at,
  service_ends_at,
  buffer_before_minutes,
  buffer_after_minutes
) VALUES
  (
    '00000000-0000-0000-0000-000000000801',
    1,
    '00000000-0000-0000-0000-000000000301',
    60.00,
    '2030-01-15 09:00:00+00',
    '2030-01-15 09:30:00+00',
    5,
    0
  ),
  (
    '00000000-0000-0000-0000-000000000801',
    2,
    '00000000-0000-0000-0000-000000000302',
    25.00,
    '2030-01-15 09:30:00+00',
    '2030-01-15 09:45:00+00',
    0,
    0
  ),
  (
    '00000000-0000-0000-0000-000000000801',
    3,
    '00000000-0000-0000-0000-000000000303',
    80.00,
    '2030-01-15 09:45:00+00',
    '2030-01-15 10:30:00+00',
    0,
    10
  )
ON CONFLICT (booking_id, ordinal) DO NOTHING;

INSERT INTO knowledge.documents (
  id,
  document_type,
  service_id,
  source_content,
  content_hash,
  publication_status,
  created_at,
  updated_at
) VALUES
  (
    '00000000-0000-0000-0000-000000000901',
    'preparation',
    '00000000-0000-0000-0000-000000000302',
    'No special preparation is required for this sample blood count.',
    encode(
      extensions.digest(
        'No special preparation is required for this sample blood count.',
        'sha256'
      ),
      'hex'
    ),
    'approved',
    '2026-01-01 00:00:00+00',
    '2026-01-01 00:00:00+00'
  ),
  (
    '00000000-0000-0000-0000-000000000902',
    'faq',
    NULL,
    'This draft answer must not be retrieved.',
    encode(
      extensions.digest('This draft answer must not be retrieved.', 'sha256'),
      'hex'
    ),
    'draft',
    '2026-01-01 00:00:00+00',
    '2026-01-01 00:00:00+00'
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO knowledge.document_chunks (
  id,
  document_id,
  ordinal,
  content,
  embedding
) VALUES
  (
    '00000000-0000-0000-0000-000000000911',
    '00000000-0000-0000-0000-000000000901',
    1,
    'No special preparation is required for this sample blood count.',
    array_fill(0::REAL, ARRAY[3072])::extensions.vector(3072)
  ),
  (
    '00000000-0000-0000-0000-000000000912',
    '00000000-0000-0000-0000-000000000902',
    1,
    'This draft answer must not be retrieved.',
    array_fill(0::REAL, ARRAY[3072])::extensions.vector(3072)
  )
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF to_regclass('clinical.service_rules') IS NOT NULL THEN
    INSERT INTO clinical.service_rules (
      id,
      service_id,
      rule_type,
      rule_text,
      rule_data,
      publication_status,
      created_at,
      updated_at
    ) VALUES
    (
      '00000000-0000-0000-0000-000000000a01',
      '00000000-0000-0000-0000-000000000302',
      'preparation',
      'No fasting is required for this sample service.',
      '{"fasting_required":false}'::JSONB,
      'approved',
      '2026-01-01 00:00:00+00',
      '2026-01-01 00:00:00+00'
    ),
    (
      '00000000-0000-0000-0000-000000000a02',
      '00000000-0000-0000-0000-000000000302',
      'warning',
      'This draft rule must not be shown to runtime AI.',
      '{"sample":true}'::JSONB,
      'draft',
      '2026-01-01 00:00:00+00',
      '2026-01-01 00:00:00+00'
    )
    ON CONFLICT (id) DO NOTHING;
  END IF;
END
$$;

COMMIT;
