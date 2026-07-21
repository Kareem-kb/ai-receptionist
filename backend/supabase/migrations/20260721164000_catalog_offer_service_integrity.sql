-- Keep an offer's active lifecycle truthful: a service-specific active offer
-- may only point at a service that is itself active.

UPDATE private.offers offer
SET status = 'inactive'
FROM private.catalog_services service
WHERE offer.service_id = service.id
  AND offer.status = 'active'
  AND service.status <> 'active';

CREATE OR REPLACE FUNCTION private.enforce_active_offer_service_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, private
AS $$
DECLARE
  target_service_id UUID;
BEGIN
  target_service_id := CASE
    WHEN TG_TABLE_NAME = 'offers' THEN NEW.service_id
    ELSE NEW.id
  END;

  IF target_service_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM private.offers offer
    JOIN private.catalog_services service ON service.id = offer.service_id
    WHERE offer.service_id = target_service_id
      AND offer.status = 'active'
      AND service.status <> 'active'
  ) THEN
    RAISE EXCEPTION 'An active offer may target only an active catalog service.'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'offers_active_service_check';
  END IF;

  RETURN NEW;
END;
$$;

CREATE CONSTRAINT TRIGGER trg_offer_active_service_integrity
AFTER INSERT OR UPDATE ON private.offers
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION private.enforce_active_offer_service_integrity();

CREATE CONSTRAINT TRIGGER trg_service_active_offer_integrity
AFTER UPDATE ON private.catalog_services
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION private.enforce_active_offer_service_integrity();

ALTER FUNCTION private.validate_outpatient_catalog(DATE)
  RENAME TO validate_outpatient_catalog_without_active_offer_service;

CREATE FUNCTION private.validate_outpatient_catalog(as_of_date DATE DEFAULT CURRENT_DATE)
RETURNS TABLE (error_code TEXT, entity_code TEXT, detail TEXT)
LANGUAGE sql
STABLE
SET search_path = pg_catalog, private
AS $$
  SELECT *
  FROM private.validate_outpatient_catalog_without_active_offer_service(as_of_date)
  UNION ALL
  SELECT 'active_offer_inactive_service', offer.code,
         'Active offer targets a non-active catalog service.'
  FROM private.offers offer
  JOIN private.catalog_services service ON service.id = offer.service_id
  WHERE offer.status = 'active'
    AND service.status <> 'active'
$$;

REVOKE EXECUTE ON FUNCTION private.enforce_active_offer_service_integrity()
  FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION private.validate_outpatient_catalog_without_active_offer_service(DATE)
  FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION private.validate_outpatient_catalog(DATE)
  FROM PUBLIC, anon, authenticated;
