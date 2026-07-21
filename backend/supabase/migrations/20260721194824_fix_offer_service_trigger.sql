-- The original shared trigger used a CASE expression that referenced fields
-- from both row shapes. PL/pgSQL resolves NEW.service_id on catalog_services
-- even though that table has no such field, so catalog imports failed at
-- deferred-constraint evaluation time.

CREATE OR REPLACE FUNCTION private.enforce_active_offer_service_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, private
AS $$
DECLARE
  target_service_id UUID;
BEGIN
  IF TG_TABLE_NAME = 'offers' THEN
    target_service_id := NEW.service_id;
  ELSIF TG_TABLE_NAME = 'catalog_services' THEN
    target_service_id := NEW.id;
  ELSE
    RAISE EXCEPTION 'Unsupported table for offer-service integrity trigger: %', TG_TABLE_NAME;
  END IF;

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

REVOKE EXECUTE ON FUNCTION private.enforce_active_offer_service_integrity()
  FROM PUBLIC, anon, authenticated;
