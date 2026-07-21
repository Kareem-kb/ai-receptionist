-- Make dashboard catalog decisions durable across later file imports and enforce
-- the routing/identity invariants used by the catalog admin API.

ALTER TABLE private.catalog_import_tombstones
  DROP CONSTRAINT IF EXISTS catalog_import_tombstones_entity_type_check;

ALTER TABLE private.catalog_import_tombstones
  ADD CONSTRAINT catalog_import_tombstones_entity_type_check CHECK (entity_type IN (
    'service', 'doctor_profile', 'care_guidance'
  ));

-- A doctor's editable display name is not a safe import identity. Keep the
-- normalized source name in a private mapping so future imports still resolve
-- the same directory row after an administrator edits that name.
CREATE TABLE private.catalog_doctor_import_keys (
  import_key TEXT PRIMARY KEY CHECK (
    import_key = lower(btrim(import_key)) AND char_length(import_key) BETWEEN 2 AND 200
  ),
  doctor_id UUID NOT NULL REFERENCES public.doctors(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX catalog_doctor_import_keys_doctor_id_idx
  ON private.catalog_doctor_import_keys (doctor_id);

ALTER TABLE private.catalog_doctor_import_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.catalog_doctor_import_keys FROM PUBLIC, anon, authenticated;

INSERT INTO private.catalog_doctor_import_keys (import_key, doctor_id)
SELECT DISTINCT ON (lower(btrim(doctor.name)))
  lower(btrim(doctor.name)), doctor.id
FROM private.doctor_profiles profile
JOIN public.doctors doctor ON doctor.id = profile.doctor_id
WHERE char_length(btrim(doctor.name)) BETWEEN 2 AND 200
ORDER BY lower(btrim(doctor.name)), profile.updated_at DESC
ON CONFLICT DO NOTHING;

-- Preserve historical source/display names as import identities too. This is
-- especially important when a profile was renamed and later removed: its
-- doctor-ID tombstone must still protect the original file key.
INSERT INTO private.catalog_doctor_import_keys (import_key, doctor_id)
SELECT DISTINCT ON (lower(btrim(history.name)))
  lower(btrim(history.name)), event.entity_id
FROM private.catalog_change_events event
CROSS JOIN LATERAL (
  VALUES
    (event.before_data->'doctor'->>'name'),
    (event.after_data->'doctor'->>'name')
) history(name)
JOIN public.doctors doctor ON doctor.id = event.entity_id
WHERE event.entity_type = 'doctor_profile'
  AND event.entity_id IS NOT NULL
  AND char_length(btrim(history.name)) BETWEEN 2 AND 200
ORDER BY lower(btrim(history.name)), event.created_at DESC, event.id DESC
ON CONFLICT DO NOTHING;

-- Convert historical audit events into the ownership markers now used by the
-- importer. This migration deliberately runs before any later reconciliation.
UPDATE private.catalog_services service
SET source = 'dashboard',
    metadata = service.metadata || '{"managed_by":"dashboard"}'::jsonb
WHERE EXISTS (
  SELECT 1
  FROM private.catalog_change_events event
  WHERE event.entity_type = 'service'
    AND event.entity_id = service.id
    AND event.action IN ('service_created', 'service_updated')
);

UPDATE private.service_variants variant
SET metadata = variant.metadata || '{"managed_by":"dashboard"}'::jsonb
WHERE EXISTS (
  SELECT 1
  FROM private.catalog_change_events event
  WHERE event.entity_type = 'variant'
    AND event.entity_id = variant.id
    AND event.action IN ('variant_created', 'variant_updated')
);

UPDATE private.service_price_versions price
SET metadata = price.metadata || '{"managed_by":"dashboard"}'::jsonb
WHERE EXISTS (
  SELECT 1
  FROM private.catalog_change_events event
  WHERE event.entity_type = 'price'
    AND event.entity_id = price.id
    AND event.action IN ('price_created', 'price_status_changed')
);

UPDATE private.offers offer
SET source = 'dashboard'
WHERE EXISTS (
  SELECT 1
  FROM private.catalog_change_events event
  WHERE event.entity_type = 'offer'
    AND event.entity_id = offer.id
    AND event.action IN ('offer_created', 'offer_updated')
);

UPDATE private.doctor_profiles profile
SET source = 'dashboard'
WHERE EXISTS (
  SELECT 1
  FROM private.catalog_change_events event
  WHERE event.entity_type = 'doctor_profile'
    AND event.entity_id = profile.doctor_id
    AND event.action IN ('doctor_profile_created', 'doctor_profile_updated')
);

UPDATE private.care_guidance_cards guidance
SET source = 'dashboard'
WHERE EXISTS (
  SELECT 1
  FROM private.catalog_change_events event
  WHERE event.entity_type = 'care_guidance'
    AND event.entity_id = guidance.id
    AND event.action IN (
      'guidance_created', 'guidance_updated', 'guidance_approved', 'guidance_retired'
    )
);

UPDATE private.catalog_services package
SET source = 'dashboard',
    metadata = package.metadata || '{"managed_by":"dashboard"}'::jsonb
WHERE EXISTS (
  SELECT 1
  FROM private.catalog_change_events event
  WHERE event.entity_type = 'package'
    AND event.entity_id = package.id
    AND event.action = 'package_components_updated'
);

UPDATE private.package_components component
SET managed_by = 'dashboard'
WHERE EXISTS (
  SELECT 1
  FROM private.catalog_change_events event
  WHERE event.entity_type = 'package'
    AND event.entity_id = component.package_service_id
    AND event.action = 'package_components_updated'
);

-- Preserve a removal only when it is the latest lifecycle event for that key.
-- A later create/update represents an intentional restore and must win.
WITH latest_service_event AS (
  SELECT DISTINCT ON (event.entity_code)
    event.entity_code, event.action
  FROM private.catalog_change_events event
  WHERE event.entity_type = 'service'
    AND event.action IN ('service_created', 'service_updated', 'service_deleted')
  ORDER BY event.entity_code, event.created_at DESC, event.id DESC
)
DELETE FROM private.catalog_import_tombstones tombstone
USING latest_service_event event
WHERE tombstone.entity_type = 'service'
  AND tombstone.entity_key = event.entity_code
  AND event.action <> 'service_deleted';

WITH latest_service_event AS (
  SELECT DISTINCT ON (event.entity_code)
    event.entity_code, event.action, event.actor_email, event.actor_user_id, event.created_at
  FROM private.catalog_change_events event
  WHERE event.entity_type = 'service'
    AND event.action IN ('service_created', 'service_updated', 'service_deleted')
  ORDER BY event.entity_code, event.created_at DESC, event.id DESC
)
INSERT INTO private.catalog_import_tombstones (
  entity_type, entity_key, deleted_by, deleted_at
)
SELECT
  'service', event.entity_code,
  COALESCE(event.actor_email, event.actor_user_id::text), event.created_at
FROM latest_service_event event
WHERE event.action = 'service_deleted'
ON CONFLICT (entity_type, entity_key) DO UPDATE
SET deleted_by = EXCLUDED.deleted_by,
    deleted_at = EXCLUDED.deleted_at;

WITH latest_doctor_event AS (
  SELECT DISTINCT ON (event.entity_id)
    event.entity_id, event.action
  FROM private.catalog_change_events event
  WHERE event.entity_type = 'doctor_profile'
    AND event.entity_id IS NOT NULL
    AND event.action IN (
      'doctor_profile_created', 'doctor_profile_updated', 'doctor_profile_removed'
    )
  ORDER BY event.entity_id, event.created_at DESC, event.id DESC
)
DELETE FROM private.catalog_import_tombstones tombstone
USING latest_doctor_event event
WHERE tombstone.entity_type = 'doctor_profile'
  AND tombstone.entity_key = event.entity_id::text
  AND event.action <> 'doctor_profile_removed';

WITH latest_doctor_event AS (
  SELECT DISTINCT ON (event.entity_id)
    event.entity_id, event.action, event.actor_email, event.actor_user_id, event.created_at
  FROM private.catalog_change_events event
  WHERE event.entity_type = 'doctor_profile'
    AND event.entity_id IS NOT NULL
    AND event.action IN (
      'doctor_profile_created', 'doctor_profile_updated', 'doctor_profile_removed'
    )
  ORDER BY event.entity_id, event.created_at DESC, event.id DESC
)
INSERT INTO private.catalog_import_tombstones (
  entity_type, entity_key, deleted_by, deleted_at
)
SELECT
  'doctor_profile', event.entity_id::text,
  COALESCE(event.actor_email, event.actor_user_id::text), event.created_at
FROM latest_doctor_event event
WHERE event.action = 'doctor_profile_removed'
ON CONFLICT (entity_type, entity_key) DO UPDATE
SET deleted_by = EXCLUDED.deleted_by,
    deleted_at = EXCLUDED.deleted_at;

WITH latest_guidance_event AS (
  SELECT DISTINCT ON (event.entity_code)
    event.entity_code, event.action
  FROM private.catalog_change_events event
  WHERE event.entity_type = 'care_guidance'
    AND event.action IN (
      'guidance_created', 'guidance_updated', 'guidance_approved',
      'guidance_retired', 'guidance_deleted'
    )
  ORDER BY event.entity_code, event.created_at DESC, event.id DESC
)
DELETE FROM private.catalog_import_tombstones tombstone
USING latest_guidance_event event
WHERE tombstone.entity_type = 'care_guidance'
  AND tombstone.entity_key = event.entity_code
  AND event.action <> 'guidance_deleted';

WITH latest_guidance_event AS (
  SELECT DISTINCT ON (event.entity_code)
    event.entity_code, event.action, event.actor_email, event.actor_user_id, event.created_at
  FROM private.catalog_change_events event
  WHERE event.entity_type = 'care_guidance'
    AND event.action IN (
      'guidance_created', 'guidance_updated', 'guidance_approved',
      'guidance_retired', 'guidance_deleted'
    )
  ORDER BY event.entity_code, event.created_at DESC, event.id DESC
)
INSERT INTO private.catalog_import_tombstones (
  entity_type, entity_key, deleted_by, deleted_at
)
SELECT
  'care_guidance', event.entity_code,
  COALESCE(event.actor_email, event.actor_user_id::text), event.created_at
FROM latest_guidance_event event
WHERE event.action = 'guidance_deleted'
ON CONFLICT (entity_type, entity_key) DO UPDATE
SET deleted_by = EXCLUDED.deleted_by,
    deleted_at = EXCLUDED.deleted_at;

-- If an older API hard-deleted a currently tombstoned imported service,
-- reconstruct its recoverable row so foreign-key history has a home.
WITH latest_service_event AS (
  SELECT DISTINCT ON (event.entity_code)
    event.entity_code, event.action, event.before_data
  FROM private.catalog_change_events event
  WHERE event.entity_type = 'service'
    AND event.action IN ('service_created', 'service_updated', 'service_deleted')
  ORDER BY event.entity_code, event.created_at DESC, event.id DESC
), latest_deleted AS (
  SELECT DISTINCT ON (event.entity_code)
    event.entity_code,
    jsonb_populate_record(NULL::private.catalog_services, event.before_data) AS restored
  FROM latest_service_event event
  JOIN private.catalog_import_tombstones tombstone
    ON tombstone.entity_type = 'service'
   AND tombstone.entity_key = event.entity_code
  WHERE event.action = 'service_deleted'
    AND event.before_data IS NOT NULL
    AND event.before_data->'metadata' ? 'catalog_version'
  ORDER BY event.entity_code
)
INSERT INTO private.catalog_services AS current_service (
  id, code, nphies_code, loinc_code, name_en, name_ar,
  description_en, description_ar, category, department, unit,
  adult_applicable, pediatric_applicable, min_age_years, max_age_years,
  assessment_required, prescription_required, physician_order_required,
  safety_level, safety_notes_en, safety_notes_ar, status, source, approver,
  review_date, search_aliases_en, search_aliases_ar, metadata, created_at, updated_at
)
SELECT
  (deleted.restored).id,
  deleted.entity_code,
  (deleted.restored).nphies_code,
  (deleted.restored).loinc_code,
  (deleted.restored).name_en,
  (deleted.restored).name_ar,
  COALESCE((deleted.restored).description_en, ''),
  COALESCE((deleted.restored).description_ar, ''),
  (deleted.restored).category,
  (deleted.restored).department,
  (deleted.restored).unit,
  COALESCE((deleted.restored).adult_applicable, true),
  COALESCE((deleted.restored).pediatric_applicable, false),
  (deleted.restored).min_age_years,
  (deleted.restored).max_age_years,
  COALESCE((deleted.restored).assessment_required, false),
  COALESCE((deleted.restored).prescription_required, false),
  COALESCE((deleted.restored).physician_order_required, false),
  COALESCE((deleted.restored).safety_level, 'routine'),
  COALESCE((deleted.restored).safety_notes_en, ''),
  COALESCE((deleted.restored).safety_notes_ar, ''),
  'retired',
  'dashboard',
  (deleted.restored).approver,
  (deleted.restored).review_date,
  COALESCE((deleted.restored).search_aliases_en, '{}'),
  COALESCE((deleted.restored).search_aliases_ar, '{}'),
  COALESCE((deleted.restored).metadata, '{}'::jsonb)
    || '{"managed_by":"dashboard","tombstone":true}'::jsonb,
  COALESCE((deleted.restored).created_at, now()),
  now()
FROM latest_deleted deleted
WHERE (deleted.restored).id IS NOT NULL
  AND (deleted.restored).name_en IS NOT NULL
  AND (deleted.restored).name_ar IS NOT NULL
  AND (deleted.restored).category IS NOT NULL
  AND (deleted.restored).unit IS NOT NULL
ON CONFLICT (code) DO UPDATE
SET status = 'retired',
    source = 'dashboard',
    metadata = current_service.metadata
      || '{"managed_by":"dashboard","tombstone":true}'::jsonb;

UPDATE private.catalog_services service
SET status = 'retired', source = 'dashboard',
    metadata = service.metadata || '{"managed_by":"dashboard","tombstone":true}'::jsonb
WHERE EXISTS (
  SELECT 1
  FROM private.catalog_import_tombstones tombstone
  WHERE tombstone.entity_type = 'service'
    AND tombstone.entity_key = service.code
);

UPDATE private.service_price_versions price
SET approval_status = 'retired',
    metadata = price.metadata || '{"managed_by":"dashboard"}'::jsonb
FROM private.catalog_services service
WHERE service.id = price.service_id
  AND service.metadata->>'tombstone' = 'true'
  AND price.approval_status <> 'retired';

UPDATE private.service_variants variant
SET status = 'retired',
    metadata = variant.metadata || '{"managed_by":"dashboard"}'::jsonb
FROM private.catalog_services service
WHERE service.id = variant.service_id
  AND service.metadata->>'tombstone' = 'true'
  AND variant.status <> 'retired';

UPDATE private.offers offer
SET status = 'inactive', source = 'dashboard'
FROM private.catalog_services service
WHERE service.id = offer.service_id
  AND service.metadata->>'tombstone' = 'true'
  AND offer.status NOT IN ('inactive', 'expired');

-- Bring every department string already present in catalog/admin data into the
-- canonical registry. Known bilingual rows win; newly discovered names use the
-- English source value until an administrator supplies the Arabic display name.
INSERT INTO private.catalog_departments (name_en, name_ar)
SELECT source.name_en, source.name_en
FROM (
  SELECT department AS name_en FROM private.catalog_services WHERE department IS NOT NULL
  UNION
  SELECT department FROM private.offers WHERE department IS NOT NULL
  UNION
  SELECT department FROM private.service_variants WHERE department IS NOT NULL
  UNION
  SELECT recommended_department FROM private.care_guidance_cards
    WHERE recommended_department IS NOT NULL
  UNION
  SELECT department FROM public.doctors WHERE department IS NOT NULL
) source
WHERE NOT EXISTS (
  SELECT 1
  FROM private.catalog_departments existing
  WHERE lower(btrim(existing.name_en)) = lower(btrim(source.name_en))
);

-- A base service price is the service-wide route; service-scoped variants are
-- redundant and can make two equal-precedence prices ambiguous. Retire any
-- legacy instances, preserve their history, and reject future rows.
UPDATE private.service_price_versions price
SET approval_status = 'retired',
    metadata = price.metadata || '{"managed_by":"dashboard"}'::jsonb
FROM private.service_variants variant
WHERE variant.id = price.variant_id
  AND variant.scope_type = 'service'
  AND price.approval_status <> 'retired';

UPDATE private.service_variants
SET status = 'retired',
    metadata = metadata || '{"managed_by":"dashboard"}'::jsonb
WHERE scope_type = 'service' AND status <> 'retired';

ALTER TABLE private.service_variants
  ADD CONSTRAINT service_variants_nonredundant_scope_check
  CHECK (scope_type <> 'service') NOT VALID;

ALTER TABLE private.service_variants
  ADD CONSTRAINT service_variants_reachable_age_rule_check
  CHECK (
    (
      adult_applicable IS NULL
      AND pediatric_applicable IS NULL
      AND min_age_years IS NULL
      AND max_age_years IS NULL
    )
    OR adult_applicable IS TRUE
    OR pediatric_applicable IS TRUE
  ) NOT VALID;

ALTER TABLE private.service_variants
  VALIDATE CONSTRAINT service_variants_reachable_age_rule_check;

CREATE OR REPLACE FUNCTION private.canonical_catalog_doctor_rank(value TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog, private
AS $$
  SELECT CASE
    WHEN value IS NULL THEN NULL
    WHEN lower(btrim(value)) ~ '(consultant|استشاري)' THEN 'Consultant'
    WHEN lower(btrim(value)) ~ '(specialist|أخصائي|اخصائي)' THEN 'Specialist'
    WHEN lower(btrim(value)) ~ '(general practitioner|general dentist|(^|[^[:alnum:]])gp([^[:alnum:]]|$)|طبيب عام|ممارس عام)'
      THEN 'General Practitioner'
    ELSE NULL
  END
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM private.service_variants
    WHERE scope_type = 'rank'
      AND private.canonical_catalog_doctor_rank(doctor_rank) IS NULL
  ) THEN
    RAISE EXCEPTION 'A doctor-rank service variant is not General Practitioner, Specialist, or Consultant; correct the rank before applying this migration.'
      USING ERRCODE = 'check_violation';
  END IF;
END
$$;

UPDATE private.service_variants
SET doctor_rank = private.canonical_catalog_doctor_rank(doctor_rank)
WHERE scope_type = 'rank'
  AND doctor_rank IS DISTINCT FROM private.canonical_catalog_doctor_rank(doctor_rank);

ALTER TABLE private.service_variants
  ADD CONSTRAINT service_variants_canonical_doctor_rank_check
  CHECK (
    scope_type <> 'rank'
    OR doctor_rank IN ('General Practitioner', 'Specialist', 'Consultant')
  ) NOT VALID;

ALTER TABLE private.service_variants
  VALIDATE CONSTRAINT service_variants_canonical_doctor_rank_check;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM private.service_variants left_variant
    JOIN private.service_variants right_variant
      ON right_variant.id > left_variant.id
     AND right_variant.service_id = left_variant.service_id
     AND right_variant.scope_type = left_variant.scope_type
     AND right_variant.doctor_id IS NOT DISTINCT FROM left_variant.doctor_id
     AND lower(COALESCE(btrim(right_variant.department), '')) =
         lower(COALESCE(btrim(left_variant.department), ''))
     AND COALESCE(private.canonical_catalog_doctor_rank(right_variant.doctor_rank), '') =
         COALESCE(private.canonical_catalog_doctor_rank(left_variant.doctor_rank), '')
    WHERE left_variant.status = 'active'
      AND right_variant.status = 'active'
      AND numrange(left_variant.min_age_years, left_variant.max_age_years, '[]')
          && numrange(right_variant.min_age_years, right_variant.max_age_years, '[]')
      AND (
        (
          (
            left_variant.adult_applicable IS TRUE
            OR (
              left_variant.adult_applicable IS NULL
              AND left_variant.pediatric_applicable IS NULL
              AND left_variant.min_age_years IS NULL
              AND left_variant.max_age_years IS NULL
            )
          )
          AND (
            right_variant.adult_applicable IS TRUE
            OR (
              right_variant.adult_applicable IS NULL
              AND right_variant.pediatric_applicable IS NULL
              AND right_variant.min_age_years IS NULL
              AND right_variant.max_age_years IS NULL
            )
          )
        )
        OR
        (
          (
            left_variant.pediatric_applicable IS TRUE
            OR (
              left_variant.adult_applicable IS NULL
              AND left_variant.pediatric_applicable IS NULL
              AND left_variant.min_age_years IS NULL
              AND left_variant.max_age_years IS NULL
            )
          )
          AND (
            right_variant.pediatric_applicable IS TRUE
            OR (
              right_variant.adult_applicable IS NULL
              AND right_variant.pediatric_applicable IS NULL
              AND right_variant.min_age_years IS NULL
              AND right_variant.max_age_years IS NULL
            )
          )
        )
      )
  ) THEN
    RAISE EXCEPTION 'Active service variants contain overlapping routing criteria; retire or narrow the conflicting routes before applying this migration.'
      USING ERRCODE = 'unique_violation';
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION private.enforce_active_variant_route_nonoverlap()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, private
AS $$
DECLARE
  new_universal BOOLEAN;
BEGIN
  IF NEW.status <> 'active' THEN
    RETURN NEW;
  END IF;

  IF NEW.scope_type = 'rank' THEN
    NEW.doctor_rank := private.canonical_catalog_doctor_rank(NEW.doctor_rank);
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(
    'catalog-variant-route:' || NEW.service_id::text || ':' || NEW.scope_type || ':' ||
    COALESCE(NEW.doctor_id::text, '') || ':' || lower(COALESCE(btrim(NEW.department), '')) || ':' ||
    COALESCE(private.canonical_catalog_doctor_rank(NEW.doctor_rank), ''),
    0
  ));

  new_universal := NEW.adult_applicable IS NULL
    AND NEW.pediatric_applicable IS NULL
    AND NEW.min_age_years IS NULL
    AND NEW.max_age_years IS NULL;

  IF EXISTS (
    SELECT 1
    FROM private.service_variants existing
    WHERE existing.id <> NEW.id
      AND existing.status = 'active'
      AND existing.service_id = NEW.service_id
      AND existing.scope_type = NEW.scope_type
      AND existing.doctor_id IS NOT DISTINCT FROM NEW.doctor_id
      AND lower(COALESCE(btrim(existing.department), '')) =
          lower(COALESCE(btrim(NEW.department), ''))
      AND COALESCE(private.canonical_catalog_doctor_rank(existing.doctor_rank), '') =
          COALESCE(private.canonical_catalog_doctor_rank(NEW.doctor_rank), '')
      AND numrange(existing.min_age_years, existing.max_age_years, '[]')
          && numrange(NEW.min_age_years, NEW.max_age_years, '[]')
      AND (
        (
          (existing.adult_applicable IS TRUE OR (
            existing.adult_applicable IS NULL
            AND existing.pediatric_applicable IS NULL
            AND existing.min_age_years IS NULL
            AND existing.max_age_years IS NULL
          ))
          AND (NEW.adult_applicable IS TRUE OR new_universal)
        )
        OR
        (
          (existing.pediatric_applicable IS TRUE OR (
            existing.adult_applicable IS NULL
            AND existing.pediatric_applicable IS NULL
            AND existing.min_age_years IS NULL
            AND existing.max_age_years IS NULL
          ))
          AND (NEW.pediatric_applicable IS TRUE OR new_universal)
        )
      )
  ) THEN
    RAISE EXCEPTION 'Active service variant routing criteria overlap an existing route.'
      USING ERRCODE = 'unique_violation',
            CONSTRAINT = 'service_variants_active_route_nonoverlap';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_service_variant_route_nonoverlap
BEFORE INSERT OR UPDATE OF service_id, scope_type, doctor_id, department, doctor_rank,
  adult_applicable, pediatric_applicable, min_age_years, max_age_years, status
ON private.service_variants
FOR EACH ROW EXECUTE FUNCTION private.enforce_active_variant_route_nonoverlap();

-- Offers target exactly one level (or none for a global offer). Normalize old
-- intersections deterministically before enforcing that contract.
UPDATE private.offers
SET category = NULL, department = NULL
WHERE service_id IS NOT NULL;

UPDATE private.offers
SET department = NULL
WHERE service_id IS NULL AND category IS NOT NULL;

ALTER TABLE private.offers
  ADD CONSTRAINT offers_single_target_check
  CHECK (num_nonnulls(service_id, category, department) <= 1) NOT VALID;

ALTER TABLE private.offers VALIDATE CONSTRAINT offers_single_target_check;

CREATE OR REPLACE FUNCTION private.enforce_catalog_code_immutability()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF NEW.code IS DISTINCT FROM OLD.code THEN
    RAISE EXCEPTION '% code is immutable after creation.', TG_TABLE_NAME
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_service_variant_code_immutability
BEFORE UPDATE OF code ON private.service_variants
FOR EACH ROW EXECUTE FUNCTION private.enforce_catalog_code_immutability();

CREATE TRIGGER trg_offer_code_immutability
BEFORE UPDATE OF code ON private.offers
FOR EACH ROW EXECUTE FUNCTION private.enforce_catalog_code_immutability();

REVOKE EXECUTE ON FUNCTION private.enforce_catalog_code_immutability()
  FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION private.enforce_active_variant_route_nonoverlap()
  FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION private.canonical_catalog_doctor_rank(TEXT)
  FROM PUBLIC, anon, authenticated;
