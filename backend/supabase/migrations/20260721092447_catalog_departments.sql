CREATE TABLE private.catalog_departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name_en TEXT NOT NULL CHECK (char_length(trim(name_en)) BETWEEN 2 AND 200),
  name_ar TEXT NOT NULL CHECK (char_length(trim(name_ar)) BETWEEN 2 AND 200),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX catalog_departments_name_en_unique_idx
  ON private.catalog_departments (lower(name_en));

INSERT INTO private.catalog_departments (name_en, name_ar) VALUES
  ('Dental Clinic', 'عيادة الأسنان'),
  ('Dermatology & Aesthetics', 'الجلدية والتجميل'),
  ('Family Medicine & General Practice', 'طب الأسرة والممارسة العامة'),
  ('Imaging', 'الأشعة والتصوير'),
  ('Laboratory', 'المختبر'),
  ('Obstetrics & Gynecology (OB/GYN)', 'النساء والولادة'),
  ('Orthopedics & Physiotherapy', 'العظام والعلاج الطبيعي'),
  ('Pediatrics', 'طب الأطفال'),
  ('Reception', 'الاستقبال'),
  ('Treatment Room', 'غرفة العلاج');

INSERT INTO private.catalog_departments (name_en, name_ar)
SELECT DISTINCT source.name_en, source.name_en
FROM (
  SELECT department AS name_en FROM private.catalog_services WHERE department IS NOT NULL
  UNION
  SELECT department FROM private.offers WHERE department IS NOT NULL
  UNION
  SELECT department FROM private.service_variants WHERE department IS NOT NULL
  UNION
  SELECT recommended_department FROM private.care_guidance_cards WHERE recommended_department IS NOT NULL
  UNION
  SELECT department FROM public.doctors WHERE department IS NOT NULL
) source
WHERE NOT EXISTS (
  SELECT 1 FROM private.catalog_departments existing
  WHERE lower(existing.name_en) = lower(source.name_en)
);

ALTER TABLE private.catalog_change_events
  DROP CONSTRAINT IF EXISTS catalog_change_events_entity_type_check;

ALTER TABLE private.catalog_change_events
  ADD CONSTRAINT catalog_change_events_entity_type_check CHECK (entity_type IN (
    'service', 'price', 'offer', 'doctor_profile', 'care_guidance', 'package', 'department'
  ));

ALTER TABLE private.catalog_change_events
  DROP CONSTRAINT IF EXISTS catalog_change_events_action_check;

ALTER TABLE private.catalog_change_events
  ADD CONSTRAINT catalog_change_events_action_check CHECK (action IN (
    'service_created', 'service_updated', 'service_deleted',
    'price_created', 'price_status_changed',
    'offer_created', 'offer_updated',
    'doctor_profile_created', 'doctor_profile_updated', 'doctor_profile_removed',
    'guidance_created', 'guidance_updated', 'guidance_deleted',
    'guidance_approved', 'guidance_retired',
    'package_components_updated',
    'department_created', 'department_updated', 'department_deleted'
  ));
