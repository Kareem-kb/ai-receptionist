-- Structured outpatient catalog for Receptionist V2.
-- Runtime access is server-side only through the private schema.

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA private REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA private REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA private REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

CREATE TABLE private.catalog_imports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  catalog_version TEXT NOT NULL UNIQUE,
  source_sha256 TEXT NOT NULL,
  imported_by TEXT NOT NULL,
  row_counts JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(row_counts) = 'object'),
  imported_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE private.catalog_services (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9][A-Z0-9._-]+$'),
  nphies_code TEXT,
  loinc_code TEXT,
  name_en TEXT NOT NULL,
  name_ar TEXT NOT NULL,
  description_en TEXT NOT NULL DEFAULT '',
  description_ar TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL CHECK (category IN (
    'consultation', 'laboratory', 'imaging', 'diagnostic', 'nursing',
    'procedure', 'physiotherapy', 'dental', 'aesthetic', 'device',
    'medication_administration', 'package', 'administrative'
  )),
  department TEXT,
  unit TEXT NOT NULL,
  adult_applicable BOOLEAN NOT NULL DEFAULT true,
  pediatric_applicable BOOLEAN NOT NULL DEFAULT false,
  min_age_years NUMERIC(5,2),
  max_age_years NUMERIC(5,2),
  assessment_required BOOLEAN NOT NULL DEFAULT false,
  prescription_required BOOLEAN NOT NULL DEFAULT false,
  physician_order_required BOOLEAN NOT NULL DEFAULT false,
  safety_level TEXT NOT NULL DEFAULT 'routine' CHECK (safety_level IN ('routine', 'clinician_directed', 'urgent', 'emergency')),
  safety_notes_en TEXT NOT NULL DEFAULT '',
  safety_notes_ar TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'inactive', 'retired')),
  source TEXT NOT NULL,
  approver TEXT,
  review_date DATE,
  search_aliases_en TEXT[] NOT NULL DEFAULT '{}',
  search_aliases_ar TEXT[] NOT NULL DEFAULT '{}',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (min_age_years IS NULL OR min_age_years >= 0),
  CHECK (max_age_years IS NULL OR max_age_years >= COALESCE(min_age_years, 0)),
  CHECK (
    NOT (prescription_required OR physician_order_required)
    OR (safety_level = 'clinician_directed' AND length(trim(safety_notes_en)) > 0 AND length(trim(safety_notes_ar)) > 0)
  )
);

CREATE TABLE private.service_variants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id UUID NOT NULL REFERENCES private.catalog_services(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('service', 'doctor', 'department', 'rank', 'age')),
  doctor_id UUID REFERENCES public.doctors(id) ON DELETE RESTRICT,
  department TEXT,
  doctor_rank TEXT,
  adult_applicable BOOLEAN,
  pediatric_applicable BOOLEAN,
  min_age_years NUMERIC(5,2),
  max_age_years NUMERIC(5,2),
  name_en TEXT,
  name_ar TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'retired')),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((scope_type = 'doctor') = (doctor_id IS NOT NULL)),
  CHECK ((scope_type = 'department') = (department IS NOT NULL)),
  CHECK ((scope_type = 'rank') = (doctor_rank IS NOT NULL)),
  CHECK (min_age_years IS NULL OR min_age_years >= 0),
  CHECK (max_age_years IS NULL OR max_age_years >= COALESCE(min_age_years, 0))
);

CREATE TABLE private.service_price_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id UUID NOT NULL REFERENCES private.catalog_services(id) ON DELETE CASCADE,
  variant_id UUID REFERENCES private.service_variants(id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version > 0),
  price_type TEXT NOT NULL CHECK (price_type IN ('fixed', 'range', 'starting_at', 'included', 'quote_required')),
  amount_min NUMERIC(12,2),
  amount_max NUMERIC(12,2),
  currency CHAR(3) NOT NULL DEFAULT 'SAR' CHECK (currency = 'SAR'),
  insurance_note_en TEXT NOT NULL DEFAULT '',
  insurance_note_ar TEXT NOT NULL DEFAULT '',
  inclusions_en TEXT[] NOT NULL DEFAULT '{}',
  inclusions_ar TEXT[] NOT NULL DEFAULT '{}',
  exclusions_en TEXT[] NOT NULL DEFAULT '{}',
  exclusions_ar TEXT[] NOT NULL DEFAULT '{}',
  required_consumables_en TEXT[] NOT NULL DEFAULT '{}',
  required_consumables_ar TEXT[] NOT NULL DEFAULT '{}',
  effective_from DATE NOT NULL,
  effective_to DATE,
  source_kind TEXT NOT NULL DEFAULT 'clinic' CHECK (source_kind IN ('clinic', 'benchmark')),
  source TEXT NOT NULL,
  source_links TEXT[] NOT NULL DEFAULT '{}',
  research_date DATE,
  benchmark_median NUMERIC(12,2),
  approval_status TEXT NOT NULL DEFAULT 'draft' CHECK (approval_status IN ('draft', 'approved', 'retired')),
  approver TEXT,
  review_date DATE,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (service_id, variant_id, version),
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  CHECK (amount_min IS NULL OR amount_min >= 0),
  CHECK (amount_max IS NULL OR amount_max >= 0),
  CHECK (
    (price_type = 'fixed' AND amount_min IS NOT NULL AND amount_max = amount_min)
    OR (price_type = 'range' AND amount_min IS NOT NULL AND amount_max IS NOT NULL AND amount_max >= amount_min)
    OR (price_type = 'starting_at' AND amount_min IS NOT NULL AND amount_max IS NULL)
    OR (price_type IN ('included', 'quote_required') AND amount_min IS NULL AND amount_max IS NULL)
  ),
  CHECK (
    source_kind = 'clinic'
    OR (approval_status <> 'approved' AND research_date IS NOT NULL AND cardinality(source_links) >= 1)
  )
);

CREATE TABLE private.package_components (
  package_service_id UUID NOT NULL REFERENCES private.catalog_services(id) ON DELETE CASCADE,
  component_service_id UUID NOT NULL REFERENCES private.catalog_services(id) ON DELETE RESTRICT,
  quantity NUMERIC(10,2) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  notes_en TEXT NOT NULL DEFAULT '',
  notes_ar TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (package_service_id, component_service_id),
  CHECK (package_service_id <> component_service_id)
);

CREATE TABLE private.offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name_en TEXT NOT NULL,
  name_ar TEXT NOT NULL,
  description_en TEXT NOT NULL,
  description_ar TEXT NOT NULL,
  service_id UUID REFERENCES private.catalog_services(id) ON DELETE CASCADE,
  category TEXT,
  department TEXT,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percentage', 'fixed_amount', 'fixed_price', 'informational')),
  discount_value NUMERIC(12,2),
  currency CHAR(3) CHECK (currency IS NULL OR currency = 'SAR'),
  eligibility JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(eligibility) = 'object'),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ,
  priority INTEGER NOT NULL DEFAULT 100,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'inactive', 'expired')),
  source TEXT NOT NULL,
  approver TEXT,
  review_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR ends_at > starts_at),
  CHECK (discount_value IS NULL OR discount_value >= 0),
  CHECK ((discount_type = 'informational') = (discount_value IS NULL))
);

CREATE TABLE private.doctor_profiles (
  doctor_id UUID PRIMARY KEY REFERENCES public.doctors(id) ON DELETE CASCADE,
  name_ar TEXT NOT NULL,
  biography_en TEXT NOT NULL DEFAULT '',
  biography_ar TEXT NOT NULL DEFAULT '',
  expertise_en TEXT[] NOT NULL DEFAULT '{}',
  expertise_ar TEXT[] NOT NULL DEFAULT '{}',
  symptom_keywords_en TEXT[] NOT NULL DEFAULT '{}',
  symptom_keywords_ar TEXT[] NOT NULL DEFAULT '{}',
  age_groups TEXT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  source TEXT NOT NULL,
  approver TEXT,
  review_date DATE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE private.care_guidance_cards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  topic_en TEXT NOT NULL,
  topic_ar TEXT NOT NULL,
  symptom_keywords_en TEXT[] NOT NULL DEFAULT '{}',
  symptom_keywords_ar TEXT[] NOT NULL DEFAULT '{}',
  red_flags_en TEXT[] NOT NULL DEFAULT '{}',
  red_flags_ar TEXT[] NOT NULL DEFAULT '{}',
  comfort_guidance_en TEXT[] NOT NULL DEFAULT '{}',
  comfort_guidance_ar TEXT[] NOT NULL DEFAULT '{}',
  recommended_department TEXT,
  safety_level TEXT NOT NULL CHECK (safety_level IN ('routine', 'urgent', 'emergency')),
  escalation_en TEXT NOT NULL,
  escalation_ar TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'retired')),
  source TEXT NOT NULL,
  clinical_approver TEXT,
  review_date DATE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((status <> 'approved') OR (clinical_approver IS NOT NULL AND review_date IS NOT NULL))
);

CREATE TABLE private.catalog_change_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type TEXT NOT NULL CHECK (entity_type IN ('service', 'price', 'offer', 'doctor_profile', 'care_guidance', 'package')),
  entity_id UUID,
  entity_code TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN (
    'service_created', 'service_updated', 'price_created', 'price_status_changed',
    'offer_created', 'offer_updated', 'doctor_profile_updated',
    'guidance_approved', 'guidance_retired', 'package_components_updated'
  )),
  actor_user_id UUID NOT NULL,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('admin', 'clinician')),
  actor_email TEXT,
  before_data JSONB CHECK (before_data IS NULL OR jsonb_typeof(before_data) = 'object'),
  after_data JSONB CHECK (after_data IS NULL OR jsonb_typeof(after_data) = 'object'),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE private.ai_runs
  ADD COLUMN IF NOT EXISTS catalog_metadata JSONB NOT NULL DEFAULT '{}'::jsonb
  CHECK (jsonb_typeof(catalog_metadata) = 'object');

CREATE INDEX catalog_services_lookup_idx
  ON private.catalog_services (status, category, department);
CREATE INDEX catalog_services_aliases_en_idx
  ON private.catalog_services USING gin (search_aliases_en);
CREATE INDEX catalog_services_aliases_ar_idx
  ON private.catalog_services USING gin (search_aliases_ar);
CREATE INDEX service_variants_precedence_idx
  ON private.service_variants (service_id, scope_type, status);
CREATE INDEX service_variants_doctor_id_idx
  ON private.service_variants (doctor_id) WHERE doctor_id IS NOT NULL;
CREATE INDEX service_price_current_idx
  ON private.service_price_versions (service_id, approval_status, source_kind, effective_from DESC);
CREATE INDEX service_price_versions_variant_id_idx
  ON private.service_price_versions (variant_id) WHERE variant_id IS NOT NULL;
CREATE INDEX package_components_component_service_id_idx
  ON private.package_components (component_service_id);
CREATE INDEX offers_current_idx
  ON private.offers (status, starts_at, ends_at, priority);
CREATE INDEX offers_service_id_idx
  ON private.offers (service_id) WHERE service_id IS NOT NULL;
CREATE INDEX catalog_change_events_created_idx
  ON private.catalog_change_events (created_at DESC, entity_type);

CREATE OR REPLACE FUNCTION private.touch_catalog_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.enforce_price_version_immutability()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF ROW(
    OLD.service_id, OLD.variant_id, OLD.version, OLD.price_type,
    OLD.amount_min, OLD.amount_max, OLD.currency,
    OLD.insurance_note_en, OLD.insurance_note_ar,
    OLD.inclusions_en, OLD.inclusions_ar, OLD.exclusions_en, OLD.exclusions_ar,
    OLD.required_consumables_en, OLD.required_consumables_ar,
    OLD.effective_from, OLD.source_kind, OLD.source, OLD.source_links,
    OLD.research_date, OLD.benchmark_median
  ) IS DISTINCT FROM ROW(
    NEW.service_id, NEW.variant_id, NEW.version, NEW.price_type,
    NEW.amount_min, NEW.amount_max, NEW.currency,
    NEW.insurance_note_en, NEW.insurance_note_ar,
    NEW.inclusions_en, NEW.inclusions_ar, NEW.exclusions_en, NEW.exclusions_ar,
    NEW.required_consumables_en, NEW.required_consumables_ar,
    NEW.effective_from, NEW.source_kind, NEW.source, NEW.source_links,
    NEW.research_date, NEW.benchmark_median
  ) THEN
    RAISE EXCEPTION 'Price version content is immutable; insert a new version instead.'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.reject_catalog_history_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'Catalog import and audit history is append-only.'
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

CREATE TRIGGER trg_catalog_imports_append_only
BEFORE UPDATE OR DELETE ON private.catalog_imports
FOR EACH ROW EXECUTE FUNCTION private.reject_catalog_history_mutation();

CREATE TRIGGER trg_catalog_change_events_append_only
BEFORE UPDATE OR DELETE ON private.catalog_change_events
FOR EACH ROW EXECUTE FUNCTION private.reject_catalog_history_mutation();

CREATE TRIGGER trg_catalog_services_updated_at
BEFORE UPDATE ON private.catalog_services
FOR EACH ROW EXECUTE FUNCTION private.touch_catalog_updated_at();

CREATE TRIGGER trg_service_variants_updated_at
BEFORE UPDATE ON private.service_variants
FOR EACH ROW EXECUTE FUNCTION private.touch_catalog_updated_at();

CREATE TRIGGER trg_service_price_versions_updated_at
BEFORE UPDATE ON private.service_price_versions
FOR EACH ROW EXECUTE FUNCTION private.touch_catalog_updated_at();

CREATE TRIGGER trg_service_price_immutability
BEFORE UPDATE ON private.service_price_versions
FOR EACH ROW EXECUTE FUNCTION private.enforce_price_version_immutability();

CREATE TRIGGER trg_offers_updated_at
BEFORE UPDATE ON private.offers
FOR EACH ROW EXECUTE FUNCTION private.touch_catalog_updated_at();

CREATE TRIGGER trg_doctor_profiles_updated_at
BEFORE UPDATE ON private.doctor_profiles
FOR EACH ROW EXECUTE FUNCTION private.touch_catalog_updated_at();

CREATE TRIGGER trg_care_guidance_cards_updated_at
BEFORE UPDATE ON private.care_guidance_cards
FOR EACH ROW EXECUTE FUNCTION private.touch_catalog_updated_at();

CREATE OR REPLACE FUNCTION private.validate_outpatient_catalog(as_of_date DATE DEFAULT CURRENT_DATE)
RETURNS TABLE (error_code TEXT, entity_code TEXT, detail TEXT)
LANGUAGE sql
STABLE
SET search_path = pg_catalog, private
AS $$
  SELECT 'active_service_missing_price', s.code,
         'Active service requires a current approved clinic price or included/quote_required status.'
  FROM private.catalog_services s
  WHERE s.status = 'active'
    AND NOT EXISTS (
      SELECT 1
      FROM private.service_price_versions p
      WHERE p.service_id = s.id
        AND p.source_kind = 'clinic'
        AND p.approval_status = 'approved'
        AND p.effective_from <= as_of_date
        AND (p.effective_to IS NULL OR p.effective_to >= as_of_date)
    )
  UNION ALL
  SELECT 'expired_active_offer', o.code, 'Active offer has already expired.'
  FROM private.offers o
  WHERE o.status = 'active' AND o.ends_at IS NOT NULL AND o.ends_at < now()
  UNION ALL
  SELECT 'overlapping_current_prices',
         s.code || '/' || COALESCE(v.code, 'base'),
         'More than one approved current price exists for the same service variant.'
  FROM private.service_price_versions p
  JOIN private.catalog_services s ON s.id = p.service_id
  LEFT JOIN private.service_variants v ON v.id = p.variant_id
  WHERE p.source_kind = 'clinic'
    AND p.approval_status = 'approved'
    AND p.effective_from <= as_of_date
    AND (p.effective_to IS NULL OR p.effective_to >= as_of_date)
  GROUP BY s.code, v.code
  HAVING count(*) > 1
  UNION ALL
  SELECT 'package_inactive_component', package.code,
         'Active package references inactive component ' || component.code || '.'
  FROM private.package_components pc
  JOIN private.catalog_services package ON package.id = pc.package_service_id
  JOIN private.catalog_services component ON component.id = pc.component_service_id
  WHERE package.status = 'active' AND component.status <> 'active'
  UNION ALL
  SELECT 'package_category_invalid', package.code, 'Package component owner must have category=package.'
  FROM private.package_components pc
  JOIN private.catalog_services package ON package.id = pc.package_service_id
  WHERE package.category <> 'package';
$$;

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'catalog_imports', 'catalog_services', 'service_variants', 'service_price_versions',
    'package_components', 'offers', 'doctor_profiles', 'care_guidance_cards',
    'catalog_change_events'
  ]
  LOOP
    EXECUTE format('ALTER TABLE private.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL ON TABLE private.%I FROM PUBLIC, anon, authenticated', table_name);
  END LOOP;
END
$$;

REVOKE EXECUTE ON FUNCTION private.touch_catalog_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.enforce_price_version_immutability() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.reject_catalog_history_mutation() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.validate_outpatient_catalog(DATE) FROM PUBLIC, anon, authenticated;
