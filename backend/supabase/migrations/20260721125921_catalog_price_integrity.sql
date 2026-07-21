-- Keep catalog price groups internally consistent even when writes bypass the dashboard API.

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

ALTER TABLE private.package_components
  ADD COLUMN managed_by TEXT NOT NULL DEFAULT 'catalog_import'
  CHECK (managed_by IN ('catalog_import', 'dashboard'));

UPDATE private.package_components component
SET managed_by = 'dashboard'
FROM private.catalog_services package
WHERE package.id = component.package_service_id
  AND (
    package.source = 'dashboard'
    OR package.metadata->>'managed_by' = 'dashboard'
  );

ALTER TABLE private.service_variants
  ADD CONSTRAINT service_variants_service_id_id_key UNIQUE (service_id, id);

ALTER TABLE private.service_variants
  ADD CONSTRAINT service_variants_age_scope_applicability_check
  CHECK (
    scope_type <> 'age'
    OR adult_applicable IS TRUE
    OR pediatric_applicable IS TRUE
  ) NOT VALID;

ALTER TABLE private.service_variants
  VALIDATE CONSTRAINT service_variants_age_scope_applicability_check;

ALTER TABLE private.service_price_versions
  ADD CONSTRAINT service_price_versions_service_variant_fk
  FOREIGN KEY (service_id, variant_id)
  REFERENCES private.service_variants(service_id, id)
  ON DELETE CASCADE
  NOT VALID;

ALTER TABLE private.service_price_versions
  VALIDATE CONSTRAINT service_price_versions_service_variant_fk;

ALTER TABLE private.service_price_versions
  ADD CONSTRAINT service_price_versions_approved_metadata_check
  CHECK (
    approval_status <> 'approved'
    OR (NULLIF(btrim(approver), '') IS NOT NULL AND review_date IS NOT NULL)
  ) NOT VALID;

ALTER TABLE private.service_price_versions
  VALIDATE CONSTRAINT service_price_versions_approved_metadata_check;

ALTER TABLE private.offers
  ADD CONSTRAINT offers_percentage_discount_bounds_check
  CHECK (
    discount_type <> 'percentage'
    OR (discount_value > 0 AND discount_value <= 100)
  ) NOT VALID;

ALTER TABLE private.offers
  VALIDATE CONSTRAINT offers_percentage_discount_bounds_check;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM private.service_price_versions price
    JOIN private.service_variants variant
      ON variant.id = price.variant_id
     AND variant.service_id = price.service_id
    WHERE price.source_kind = 'clinic'
      AND price.approval_status = 'approved'
      AND price.variant_id IS NOT NULL
      AND variant.status <> 'active'
      AND (price.effective_to IS NULL OR price.effective_to >= (now() AT TIME ZONE 'Asia/Riyadh')::date)
  ) THEN
    RAISE EXCEPTION 'A current or future approved clinic price references an inactive variant; activate the variant or retire the price before applying this migration.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM private.service_price_versions left_price
    JOIN private.service_price_versions right_price
      ON right_price.service_id = left_price.service_id
     AND right_price.variant_id IS NOT DISTINCT FROM left_price.variant_id
     AND right_price.id > left_price.id
     AND right_price.source_kind = 'clinic'
     AND right_price.approval_status = 'approved'
     AND daterange(right_price.effective_from, right_price.effective_to, '[]')
         && daterange(left_price.effective_from, left_price.effective_to, '[]')
    WHERE left_price.source_kind = 'clinic'
      AND left_price.approval_status = 'approved'
  ) THEN
    RAISE EXCEPTION 'Approved clinic price periods overlap; retire or reschedule the conflicting versions before applying this migration.'
      USING ERRCODE = 'exclusion_violation';
  END IF;
END
$$;

ALTER TABLE private.service_price_versions
  ADD CONSTRAINT service_price_versions_no_approved_overlap
  EXCLUDE USING gist (
    service_id WITH =,
    (COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::uuid)) WITH =,
    daterange(effective_from, effective_to, '[]') WITH &&
  )
  WHERE (source_kind = 'clinic' AND approval_status = 'approved');

CREATE OR REPLACE FUNCTION private.enforce_approved_price_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, private
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM pg_advisory_xact_lock(
      hashtextextended(
        'catalog-price:' || OLD.service_id::text || ':' || COALESCE(OLD.variant_id::text, 'base'),
        0
      )
    );
    RETURN OLD;
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(
      'catalog-price:' || NEW.service_id::text || ':' || COALESCE(NEW.variant_id::text, 'base'),
      0
    )
  );

  IF NEW.source_kind = 'clinic' AND NEW.approval_status = 'approved' THEN
    IF NULLIF(btrim(NEW.approver), '') IS NULL OR NEW.review_date IS NULL THEN
      RAISE EXCEPTION 'Approved clinic prices require an approver and review date.'
        USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.variant_id IS NOT NULL AND NOT EXISTS (
      SELECT 1
      FROM private.service_variants variant
      WHERE variant.id = NEW.variant_id
        AND variant.service_id = NEW.service_id
        AND variant.status = 'active'
    ) THEN
      RAISE EXCEPTION 'Approved clinic prices may reference only active service variants.'
        USING ERRCODE = 'check_violation';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM private.service_price_versions existing
      WHERE existing.id <> NEW.id
        AND existing.service_id = NEW.service_id
        AND existing.variant_id IS NOT DISTINCT FROM NEW.variant_id
        AND existing.source_kind = 'clinic'
        AND existing.approval_status = 'approved'
        AND daterange(existing.effective_from, existing.effective_to, '[]')
            && daterange(NEW.effective_from, NEW.effective_to, '[]')
    ) THEN
      RAISE EXCEPTION 'Approved clinic price periods cannot overlap for the same service variant.'
        USING ERRCODE = 'exclusion_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_service_price_approved_integrity
BEFORE INSERT OR UPDATE OR DELETE ON private.service_price_versions
FOR EACH ROW EXECUTE FUNCTION private.enforce_approved_price_integrity();

CREATE OR REPLACE FUNCTION private.enforce_variant_price_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, private
AS $$
BEGIN
  IF NEW.status IN ('inactive', 'retired') AND NEW.status IS DISTINCT FROM OLD.status THEN
    PERFORM pg_advisory_xact_lock(
      hashtextextended(
        'catalog-price:' || NEW.service_id::text || ':' || NEW.id::text,
        0
      )
    );

    IF EXISTS (
      SELECT 1
      FROM private.service_price_versions price
      WHERE price.service_id = NEW.service_id
        AND price.variant_id = NEW.id
        AND price.source_kind = 'clinic'
        AND price.approval_status = 'approved'
        AND (
          price.effective_to IS NULL
          OR price.effective_to >= (now() AT TIME ZONE 'Asia/Riyadh')::date
        )
    ) THEN
      RAISE EXCEPTION 'Retire current or future approved clinic prices before deactivating this service variant.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_service_variant_price_integrity
BEFORE UPDATE OF status ON private.service_variants
FOR EACH ROW EXECUTE FUNCTION private.enforce_variant_price_integrity();

-- A price version records the routing/applicability semantics of its variant at
-- creation time. Keep those fields stable so editing a variant cannot silently
-- reinterpret current or historical price versions. Labels and lifecycle status
-- remain editable; a materially different route requires a new variant code.
CREATE OR REPLACE FUNCTION private.enforce_priced_variant_routing_immutability()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, private
AS $$
BEGIN
  IF (
    NEW.service_id IS DISTINCT FROM OLD.service_id
    OR NEW.code IS DISTINCT FROM OLD.code
    OR NEW.scope_type IS DISTINCT FROM OLD.scope_type
    OR NEW.doctor_id IS DISTINCT FROM OLD.doctor_id
    OR NEW.department IS DISTINCT FROM OLD.department
    OR NEW.doctor_rank IS DISTINCT FROM OLD.doctor_rank
    OR NEW.adult_applicable IS DISTINCT FROM OLD.adult_applicable
    OR NEW.pediatric_applicable IS DISTINCT FROM OLD.pediatric_applicable
    OR NEW.min_age_years IS DISTINCT FROM OLD.min_age_years
    OR NEW.max_age_years IS DISTINCT FROM OLD.max_age_years
  ) AND EXISTS (
    SELECT 1
    FROM private.service_price_versions price
    WHERE price.variant_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'Priced service variant routing fields are immutable; create a new variant instead.'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_priced_variant_routing_immutability
BEFORE UPDATE OF service_id, code, scope_type, doctor_id, department, doctor_rank,
  adult_applicable, pediatric_applicable, min_age_years, max_age_years
ON private.service_variants
FOR EACH ROW EXECUTE FUNCTION private.enforce_priced_variant_routing_immutability();

CREATE OR REPLACE FUNCTION private.validate_outpatient_catalog(as_of_date DATE DEFAULT CURRENT_DATE)
RETURNS TABLE (error_code TEXT, entity_code TEXT, detail TEXT)
LANGUAGE sql
STABLE
SET search_path = pg_catalog, private
AS $$
  SELECT 'active_service_missing_price', service.code,
         'Active service requires a current approved clinic price or included/quote_required status.'
  FROM private.catalog_services service
  WHERE service.status = 'active'
    AND NOT EXISTS (
      SELECT 1
      FROM private.service_price_versions price
      LEFT JOIN private.service_variants variant
        ON variant.id = price.variant_id
       AND variant.service_id = price.service_id
      WHERE price.service_id = service.id
        AND price.source_kind = 'clinic'
        AND price.approval_status = 'approved'
        AND price.effective_from <= as_of_date
        AND (price.effective_to IS NULL OR price.effective_to >= as_of_date)
        AND (price.variant_id IS NULL OR variant.status = 'active')
    )
  UNION ALL
  SELECT 'approved_price_inactive_variant',
         service.code || '/' || COALESCE(variant.code, 'missing-variant'),
         'A current approved clinic price references an inactive service variant.'
  FROM private.service_price_versions price
  JOIN private.catalog_services service ON service.id = price.service_id
  LEFT JOIN private.service_variants variant
    ON variant.id = price.variant_id
   AND variant.service_id = price.service_id
  WHERE price.variant_id IS NOT NULL
    AND price.source_kind = 'clinic'
    AND price.approval_status = 'approved'
    AND price.effective_from <= as_of_date
    AND (price.effective_to IS NULL OR price.effective_to >= as_of_date)
    AND (variant.id IS NULL OR variant.status <> 'active')
  UNION ALL
  SELECT 'expired_active_offer', offer.code, 'Active offer has already expired.'
  FROM private.offers offer
  WHERE offer.status = 'active' AND offer.ends_at IS NOT NULL AND offer.ends_at < now()
  UNION ALL
  SELECT 'overlapping_current_prices',
         service.code || '/' || COALESCE(variant.code, 'base'),
         'More than one approved current price exists for the same service variant.'
  FROM private.service_price_versions price
  JOIN private.catalog_services service ON service.id = price.service_id
  LEFT JOIN private.service_variants variant
    ON variant.id = price.variant_id
   AND variant.service_id = price.service_id
  WHERE price.source_kind = 'clinic'
    AND price.approval_status = 'approved'
    AND price.effective_from <= as_of_date
    AND (price.effective_to IS NULL OR price.effective_to >= as_of_date)
    AND (price.variant_id IS NULL OR variant.status = 'active')
  GROUP BY service.code, variant.code
  HAVING count(*) > 1
  UNION ALL
  SELECT 'package_inactive_component', package.code,
         'Active package references inactive component ' || component.code || '.'
  FROM private.package_components package_component
  JOIN private.catalog_services package ON package.id = package_component.package_service_id
  JOIN private.catalog_services component ON component.id = package_component.component_service_id
  WHERE package.status = 'active' AND component.status <> 'active'
  UNION ALL
  SELECT 'package_category_invalid', package.code,
         'Package component owner must have category=package.'
  FROM private.package_components package_component
  JOIN private.catalog_services package ON package.id = package_component.package_service_id
  WHERE package.category <> 'package';
$$;

REVOKE EXECUTE ON FUNCTION private.enforce_approved_price_integrity()
  FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION private.enforce_variant_price_integrity()
  FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION private.enforce_priced_variant_routing_immutability()
  FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION private.validate_outpatient_catalog(DATE)
  FROM PUBLIC, anon, authenticated;
