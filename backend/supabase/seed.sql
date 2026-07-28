-- DEDICATED DEMO PROJECT DATA ONLY.
-- This seed creates a fictional but realistic Jeddah clinic for demonstrations.
-- It may be used for a local database or an empty, dedicated hosted demo project.
-- Never apply it to a live clinic, customer, staging, or production database.

BEGIN;

SELECT set_config('app.suppress_audit', 'on', true);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM business.profile
    WHERE id = 1
      AND name <> 'Naseem Jeddah Medical Center'
  ) THEN
    RAISE EXCEPTION
      'Demo seed refused: this database already belongs to another business.';
  END IF;
END
$$;

-- Initial dashboard login. Rotate this password after applying the seed to a
-- hosted demo project.
--   Email: owner@naseem-clinic.test
--   Password: DemoJeddah2026!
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
  '10000000-0000-4000-8000-000000000001',
  'authenticated',
  'authenticated',
  'owner@naseem-clinic.test',
  extensions.crypt('DemoJeddah2026!', extensions.gen_salt('bf')),
  now(),
  '{"provider":"email","providers":["email"]}'::JSONB,
  '{"display_name":"Reem Al-Salem"}'::JSONB,
  now(),
  now(),
  '',
  '',
  '',
  ''
)
ON CONFLICT (id) DO UPDATE
SET email = EXCLUDED.email,
    encrypted_password = EXCLUDED.encrypted_password,
    email_confirmed_at = EXCLUDED.email_confirmed_at,
    raw_app_meta_data = EXCLUDED.raw_app_meta_data,
    raw_user_meta_data = EXCLUDED.raw_user_meta_data,
    updated_at = EXCLUDED.updated_at;

INSERT INTO auth.identities (
  id,
  provider_id,
  user_id,
  identity_data,
  provider,
  last_sign_in_at,
  created_at,
  updated_at
) VALUES (
  '11000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001',
  jsonb_build_object(
    'sub', '10000000-0000-4000-8000-000000000001',
    'email', 'owner@naseem-clinic.test',
    'email_verified', true
  ),
  'email',
  now(),
  now(),
  now()
)
ON CONFLICT (id) DO UPDATE
SET provider_id = EXCLUDED.provider_id,
    identity_data = EXCLUDED.identity_data,
    updated_at = EXCLUDED.updated_at;

INSERT INTO business.profile (
  id,
  business_type,
  name,
  currency,
  default_language,
  timezone,
  phone,
  address_text,
  map_url,
  parking_text,
  booking_horizon_days,
  slot_interval_minutes,
  updated_at
) VALUES (
  1,
  'clinic',
  'Naseem Jeddah Medical Center',
  'SAR',
  'en',
  'Asia/Riyadh',
  '+966 12 555 0148',
  'Prince Sultan Road, Al Rawdah District, Jeddah, Saudi Arabia',
  'https://maps.google.com/?q=Prince+Sultan+Road+Al+Rawdah+Jeddah',
  'Free patient parking is available behind the building. Accessible spaces are beside the main entrance.',
  90,
  15,
  now()
)
ON CONFLICT (id) DO UPDATE
SET business_type = EXCLUDED.business_type,
    name = EXCLUDED.name,
    currency = EXCLUDED.currency,
    default_language = EXCLUDED.default_language,
    timezone = EXCLUDED.timezone,
    phone = EXCLUDED.phone,
    address_text = EXCLUDED.address_text,
    map_url = EXCLUDED.map_url,
    parking_text = EXCLUDED.parking_text,
    booking_horizon_days = EXCLUDED.booking_horizon_days,
    slot_interval_minutes = EXCLUDED.slot_interval_minutes,
    updated_at = EXCLUDED.updated_at;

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
    '20000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001',
    'administrator',
    'Reem Al-Salem',
    'Clinic owner and demo workspace administrator.',
    ARRAY['Arabic', 'English'],
    false,
    '{}'::JSONB,
    now(),
    now()
  ),
  (
    '20000000-0000-4000-8000-000000000101',
    NULL,
    'doctor',
    'Dr. Sara Al-Harbi',
    'Family medicine consultant focused on preventive care and common adult health concerns.',
    ARRAY['Arabic', 'English'],
    true,
    '{
      "display_name_ar":"د. سارة الحربي",
      "department":"Family Medicine",
      "specialty":"Family Medicine",
      "rank":"Consultant",
      "expertise_en":["preventive care","general consultation","chronic condition follow-up"],
      "expertise_ar":["الرعاية الوقائية","الاستشارات العامة","متابعة الأمراض المزمنة"]
    }'::JSONB,
    now(),
    now()
  ),
  (
    '20000000-0000-4000-8000-000000000102',
    NULL,
    'doctor',
    'Dr. Omar Al-Zahrani',
    'Pediatrics specialist providing routine child consultations and follow-up care.',
    ARRAY['Arabic', 'English'],
    true,
    '{
      "display_name_ar":"د. عمر الزهراني",
      "department":"Pediatrics",
      "specialty":"Pediatrics",
      "rank":"Specialist",
      "expertise_en":["child health","pediatric consultation","growth follow-up"],
      "expertise_ar":["صحة الطفل","استشارات الأطفال","متابعة النمو"]
    }'::JSONB,
    now(),
    now()
  ),
  (
    '20000000-0000-4000-8000-000000000103',
    NULL,
    'doctor',
    'Dr. Lina Haddad',
    'Dermatology consultant for skin, hair, and nail concerns.',
    ARRAY['Arabic', 'English', 'French'],
    true,
    '{
      "display_name_ar":"د. لينا حداد",
      "department":"Dermatology",
      "specialty":"Dermatology",
      "rank":"Consultant",
      "expertise_en":["skin consultation","acne care","hair and scalp concerns"],
      "expertise_ar":["استشارات الجلدية","العناية بحب الشباب","مشكلات الشعر وفروة الرأس"]
    }'::JSONB,
    now(),
    now()
  ),
  (
    '20000000-0000-4000-8000-000000000104',
    NULL,
    'doctor',
    'Dr. Faisal Al-Qahtani',
    'Internal medicine consultant focused on diabetes, blood pressure, and adult medical follow-up.',
    ARRAY['Arabic', 'English'],
    true,
    '{
      "display_name_ar":"د. فيصل القحطاني",
      "department":"Internal Medicine",
      "specialty":"Internal Medicine",
      "rank":"Consultant",
      "expertise_en":["internal medicine consultation","diabetes follow-up","hypertension follow-up"],
      "expertise_ar":["استشارات الباطنية","متابعة السكري","متابعة ضغط الدم"]
    }'::JSONB,
    now(),
    now()
  )
ON CONFLICT (id) DO UPDATE
SET auth_user_id = EXCLUDED.auth_user_id,
    person_type = EXCLUDED.person_type,
    display_name = EXCLUDED.display_name,
    description = EXCLUDED.description,
    spoken_languages = EXCLUDED.spoken_languages,
    is_bookable = EXCLUDED.is_bookable,
    professional_data = EXCLUDED.professional_data,
    updated_at = EXCLUDED.updated_at;

INSERT INTO catalog.categories (id, name, created_at, updated_at) VALUES
  ('30000000-0000-4000-8000-000000000201', 'Family Medicine', now(), now()),
  ('30000000-0000-4000-8000-000000000202', 'Pediatrics', now(), now()),
  ('30000000-0000-4000-8000-000000000203', 'Dermatology', now(), now()),
  ('30000000-0000-4000-8000-000000000204', 'Internal Medicine', now(), now()),
  ('30000000-0000-4000-8000-000000000205', 'Care Packages', now(), now())
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name,
    updated_at = EXCLUDED.updated_at;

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
    '40000000-0000-4000-8000-000000000301',
    '30000000-0000-4000-8000-000000000201',
    'Family Medicine Consultation',
    'An in-clinic consultation for common adult health concerns and preventive care.',
    ARRAY['family doctor','general consultation','checkup','استشارة طب الأسرة','طبيب عام'],
    200.00, 30, 5, 5, 'approved', now(), now()
  ),
  (
    '40000000-0000-4000-8000-000000000302',
    '30000000-0000-4000-8000-000000000201',
    'Family Medicine Follow-up',
    'A follow-up visit after a family medicine consultation.',
    ARRAY['family follow-up','review visit','متابعة طب الأسرة'],
    150.00, 20, 0, 5, 'approved', now(), now()
  ),
  (
    '40000000-0000-4000-8000-000000000303',
    '30000000-0000-4000-8000-000000000202',
    'Pediatric Consultation',
    'An in-clinic consultation for a child with a pediatrics specialist.',
    ARRAY['child doctor','pediatrician','kids consultation','استشارة أطفال','طبيب أطفال'],
    220.00, 30, 5, 5, 'approved', now(), now()
  ),
  (
    '40000000-0000-4000-8000-000000000304',
    '30000000-0000-4000-8000-000000000202',
    'Pediatric Follow-up',
    'A follow-up visit after a pediatric consultation.',
    ARRAY['child follow-up','pediatric review','متابعة أطفال'],
    160.00, 20, 0, 5, 'approved', now(), now()
  ),
  (
    '40000000-0000-4000-8000-000000000305',
    '30000000-0000-4000-8000-000000000203',
    'Dermatology Consultation',
    'A consultation for skin, hair, scalp, or nail concerns.',
    ARRAY['skin doctor','dermatologist','acne','hair loss','استشارة جلدية','حب الشباب'],
    280.00, 30, 5, 5, 'approved', now(), now()
  ),
  (
    '40000000-0000-4000-8000-000000000306',
    '30000000-0000-4000-8000-000000000203',
    'Dermatology Follow-up',
    'A follow-up visit after a dermatology consultation.',
    ARRAY['skin follow-up','dermatology review','متابعة جلدية'],
    180.00, 20, 0, 5, 'approved', now(), now()
  ),
  (
    '40000000-0000-4000-8000-000000000307',
    '30000000-0000-4000-8000-000000000204',
    'Internal Medicine Consultation',
    'An adult internal medicine consultation for complex or ongoing medical concerns.',
    ARRAY['internist','adult medicine','باطنية','استشارة باطنية'],
    250.00, 40, 5, 5, 'approved', now(), now()
  ),
  (
    '40000000-0000-4000-8000-000000000308',
    '30000000-0000-4000-8000-000000000204',
    'Diabetes Follow-up',
    'A structured medical follow-up for an existing diabetes care plan.',
    ARRAY['diabetes review','blood sugar follow-up','متابعة السكري'],
    200.00, 30, 0, 5, 'approved', now(), now()
  ),
  (
    '40000000-0000-4000-8000-000000000309',
    '30000000-0000-4000-8000-000000000204',
    'Hypertension Follow-up',
    'A structured medical follow-up for an existing blood pressure care plan.',
    ARRAY['blood pressure review','hypertension','متابعة الضغط','ضغط الدم'],
    200.00, 30, 0, 5, 'approved', now(), now()
  ),
  (
    '40000000-0000-4000-8000-000000000310',
    '30000000-0000-4000-8000-000000000205',
    'Dermatology Care Package',
    'One dermatology consultation and one dermatology follow-up.',
    ARRAY['skin package','dermatology package','باقة الجلدية'],
    399.00, 50, 5, 5, 'approved', now(), now()
  ),
  (
    '40000000-0000-4000-8000-000000000311',
    '30000000-0000-4000-8000-000000000205',
    'Future Wellness Package',
    'A draft example that must never be exposed by the AI agent.',
    ARRAY['draft-only'],
    599.00, 60, 5, 5, 'draft', now(), now()
  )
ON CONFLICT (id) DO UPDATE
SET category_id = EXCLUDED.category_id,
    title = EXCLUDED.title,
    description = EXCLUDED.description,
    keywords = EXCLUDED.keywords,
    price = EXCLUDED.price,
    duration_minutes = EXCLUDED.duration_minutes,
    buffer_before_minutes = EXCLUDED.buffer_before_minutes,
    buffer_after_minutes = EXCLUDED.buffer_after_minutes,
    publication_status = EXCLUDED.publication_status,
    updated_at = EXCLUDED.updated_at;

INSERT INTO catalog.service_components (
  package_service_id,
  component_service_id,
  quantity
) VALUES
  (
    '40000000-0000-4000-8000-000000000310',
    '40000000-0000-4000-8000-000000000305',
    1
  ),
  (
    '40000000-0000-4000-8000-000000000310',
    '40000000-0000-4000-8000-000000000306',
    1
  )
ON CONFLICT (package_service_id, component_service_id) DO UPDATE
SET quantity = EXCLUDED.quantity;

INSERT INTO scheduling.person_services (person_id, service_id) VALUES
  ('20000000-0000-4000-8000-000000000101', '40000000-0000-4000-8000-000000000301'),
  ('20000000-0000-4000-8000-000000000101', '40000000-0000-4000-8000-000000000302'),
  ('20000000-0000-4000-8000-000000000102', '40000000-0000-4000-8000-000000000303'),
  ('20000000-0000-4000-8000-000000000102', '40000000-0000-4000-8000-000000000304'),
  ('20000000-0000-4000-8000-000000000103', '40000000-0000-4000-8000-000000000305'),
  ('20000000-0000-4000-8000-000000000103', '40000000-0000-4000-8000-000000000306'),
  ('20000000-0000-4000-8000-000000000103', '40000000-0000-4000-8000-000000000310'),
  ('20000000-0000-4000-8000-000000000104', '40000000-0000-4000-8000-000000000307'),
  ('20000000-0000-4000-8000-000000000104', '40000000-0000-4000-8000-000000000308'),
  ('20000000-0000-4000-8000-000000000104', '40000000-0000-4000-8000-000000000309')
ON CONFLICT DO NOTHING;

DELETE FROM scheduling.opening_hours;
INSERT INTO scheduling.opening_hours (day_of_week, start_local, end_local) VALUES
  (0, TIME '08:00', TIME '21:00'),
  (1, TIME '08:00', TIME '21:00'),
  (2, TIME '08:00', TIME '21:00'),
  (3, TIME '08:00', TIME '21:00'),
  (4, TIME '08:00', TIME '21:00'),
  (6, TIME '10:00', TIME '18:00');

DELETE FROM scheduling.person_working_hours;
INSERT INTO scheduling.person_working_hours (
  person_id,
  day_of_week,
  start_local,
  end_local
) VALUES
  ('20000000-0000-4000-8000-000000000101', 0, TIME '08:00', TIME '16:00'),
  ('20000000-0000-4000-8000-000000000101', 1, TIME '08:00', TIME '16:00'),
  ('20000000-0000-4000-8000-000000000101', 2, TIME '08:00', TIME '16:00'),
  ('20000000-0000-4000-8000-000000000101', 3, TIME '08:00', TIME '16:00'),
  ('20000000-0000-4000-8000-000000000101', 4, TIME '08:00', TIME '16:00'),
  ('20000000-0000-4000-8000-000000000102', 0, TIME '13:00', TIME '21:00'),
  ('20000000-0000-4000-8000-000000000102', 1, TIME '13:00', TIME '21:00'),
  ('20000000-0000-4000-8000-000000000102', 2, TIME '13:00', TIME '21:00'),
  ('20000000-0000-4000-8000-000000000102', 3, TIME '13:00', TIME '21:00'),
  ('20000000-0000-4000-8000-000000000102', 4, TIME '13:00', TIME '21:00'),
  ('20000000-0000-4000-8000-000000000103', 0, TIME '10:00', TIME '18:00'),
  ('20000000-0000-4000-8000-000000000103', 1, TIME '10:00', TIME '18:00'),
  ('20000000-0000-4000-8000-000000000103', 2, TIME '10:00', TIME '18:00'),
  ('20000000-0000-4000-8000-000000000103', 3, TIME '10:00', TIME '18:00'),
  ('20000000-0000-4000-8000-000000000103', 6, TIME '10:00', TIME '18:00'),
  ('20000000-0000-4000-8000-000000000104', 0, TIME '12:00', TIME '20:00'),
  ('20000000-0000-4000-8000-000000000104', 1, TIME '12:00', TIME '20:00'),
  ('20000000-0000-4000-8000-000000000104', 2, TIME '12:00', TIME '20:00'),
  ('20000000-0000-4000-8000-000000000104', 3, TIME '12:00', TIME '20:00'),
  ('20000000-0000-4000-8000-000000000104', 4, TIME '12:00', TIME '20:00')
ON CONFLICT DO NOTHING;

INSERT INTO scheduling.closures (closed_on, reason) VALUES
  (DATE '2026-09-23', 'Saudi National Day'),
  (DATE '2027-02-22', 'Saudi Founding Day')
ON CONFLICT (closed_on) DO UPDATE
SET reason = EXCLUDED.reason;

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
) VALUES
  (
    '50000000-0000-4000-8000-000000000401',
    'New Patient Welcome',
    'SAR 50 off selected first consultations during the demo campaign.',
    'fixed',
    50.00,
    now() - INTERVAL '30 days',
    now() + INTERVAL '180 days',
    'approved',
    now(),
    now()
  ),
  (
    '50000000-0000-4000-8000-000000000402',
    'Dermatology Package Saving',
    'Ten percent off the Dermatology Care Package during the demo campaign.',
    'percentage',
    10.00,
    now() - INTERVAL '30 days',
    now() + INTERVAL '180 days',
    'approved',
    now(),
    now()
  )
ON CONFLICT (id) DO UPDATE
SET title = EXCLUDED.title,
    description = EXCLUDED.description,
    discount_type = EXCLUDED.discount_type,
    discount_value = EXCLUDED.discount_value,
    starts_at = EXCLUDED.starts_at,
    ends_at = EXCLUDED.ends_at,
    publication_status = EXCLUDED.publication_status,
    updated_at = EXCLUDED.updated_at;

INSERT INTO catalog.promotion_services (promotion_id, service_id) VALUES
  ('50000000-0000-4000-8000-000000000401', '40000000-0000-4000-8000-000000000301'),
  ('50000000-0000-4000-8000-000000000401', '40000000-0000-4000-8000-000000000303'),
  ('50000000-0000-4000-8000-000000000401', '40000000-0000-4000-8000-000000000305'),
  ('50000000-0000-4000-8000-000000000401', '40000000-0000-4000-8000-000000000307'),
  ('50000000-0000-4000-8000-000000000402', '40000000-0000-4000-8000-000000000310')
ON CONFLICT DO NOTHING;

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
    '60000000-0000-4000-8000-000000000a01',
    '40000000-0000-4000-8000-000000000308',
    'preparation',
    'Bring your current medication list and any recent blood glucose results available to you.',
    '{}'::JSONB,
    'approved',
    now(),
    now()
  ),
  (
    '60000000-0000-4000-8000-000000000309',
    '40000000-0000-4000-8000-000000000309',
    'preparation',
    'Bring your current medication list and any recent home blood pressure readings available to you.',
    '{}'::JSONB,
    'approved',
    now(),
    now()
  ),
  (
    '60000000-0000-4000-8000-000000000310',
    '40000000-0000-4000-8000-000000000310',
    'restriction',
    'The package includes one consultation and one follow-up with the same dermatologist.',
    '{"included_visits":2}'::JSONB,
    'approved',
    now(),
    now()
  )
ON CONFLICT (id) DO UPDATE
SET service_id = EXCLUDED.service_id,
    rule_type = EXCLUDED.rule_type,
    rule_text = EXCLUDED.rule_text,
    rule_data = EXCLUDED.rule_data,
    publication_status = EXCLUDED.publication_status,
    updated_at = EXCLUDED.updated_at;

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
    '70000000-0000-4000-8000-000000000901',
    'clinic_faq',
    NULL,
    'Patients should arrive 15 minutes before their scheduled appointment. Free patient parking and accessible parking spaces are available.',
    encode(extensions.digest(
      'Patients should arrive 15 minutes before their scheduled appointment. Free patient parking and accessible parking spaces are available.',
      'sha256'
    ), 'hex'),
    'approved',
    now(),
    now()
  ),
  (
    '70000000-0000-4000-8000-000000000902',
    'service_faq',
    '40000000-0000-4000-8000-000000000310',
    'The Dermatology Care Package includes one dermatology consultation and one dermatology follow-up with the same dermatologist.',
    encode(extensions.digest(
      'The Dermatology Care Package includes one dermatology consultation and one dermatology follow-up with the same dermatologist.',
      'sha256'
    ), 'hex'),
    'approved',
    now(),
    now()
  )
ON CONFLICT (id) DO UPDATE
SET document_type = EXCLUDED.document_type,
    service_id = EXCLUDED.service_id,
    source_content = EXCLUDED.source_content,
    content_hash = EXCLUDED.content_hash,
    publication_status = EXCLUDED.publication_status,
    updated_at = EXCLUDED.updated_at;

INSERT INTO knowledge.document_chunks (
  id,
  document_id,
  ordinal,
  content,
  embedding
) VALUES
  (
    '71000000-0000-4000-8000-000000000911',
    '70000000-0000-4000-8000-000000000901',
    1,
    'Patients should arrive 15 minutes before their scheduled appointment. Free patient parking and accessible parking spaces are available.',
    array_fill(0::REAL, ARRAY[3072])::extensions.vector(3072)
  ),
  (
    '71000000-0000-4000-8000-000000000912',
    '70000000-0000-4000-8000-000000000902',
    1,
    'The Dermatology Care Package includes one dermatology consultation and one dermatology follow-up with the same dermatologist.',
    array_fill(0::REAL, ARRAY[3072])::extensions.vector(3072)
  )
ON CONFLICT (id) DO UPDATE
SET document_id = EXCLUDED.document_id,
    ordinal = EXCLUDED.ordinal,
    content = EXCLUDED.content,
    embedding = EXCLUDED.embedding;

COMMIT;
