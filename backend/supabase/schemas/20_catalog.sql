-- Current desired state for the English-authoritative service catalog.

CREATE TABLE catalog.categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE CHECK (char_length(btrim(name)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE catalog.services (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL
    REFERENCES catalog.categories(id) ON DELETE RESTRICT,
  title TEXT NOT NULL CHECK (char_length(btrim(title)) > 0),
  description TEXT,
  keywords TEXT[] NOT NULL DEFAULT '{}'
    CHECK (array_position(keywords, NULL) IS NULL),
  price NUMERIC(12,2) NOT NULL CHECK (price >= 0),
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
  buffer_before_minutes INTEGER NOT NULL DEFAULT 0
    CHECK (buffer_before_minutes >= 0),
  buffer_after_minutes INTEGER NOT NULL DEFAULT 0
    CHECK (buffer_after_minutes >= 0),
  publication_status TEXT NOT NULL DEFAULT 'draft'
    CHECK (publication_status IN ('draft', 'approved')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE catalog.promotions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL CHECK (char_length(btrim(title)) > 0),
  description TEXT,
  discount_type TEXT NOT NULL
    CHECK (discount_type IN ('percentage', 'fixed')),
  discount_value NUMERIC(12,2) NOT NULL CHECK (discount_value >= 0),
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  publication_status TEXT NOT NULL DEFAULT 'draft'
    CHECK (publication_status IN ('draft', 'approved')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR starts_at IS NULL OR starts_at < ends_at),
  CHECK (discount_type <> 'percentage' OR discount_value <= 100)
);

CREATE TABLE catalog.promotion_services (
  promotion_id UUID NOT NULL
    REFERENCES catalog.promotions(id) ON DELETE CASCADE,
  service_id UUID NOT NULL
    REFERENCES catalog.services(id) ON DELETE CASCADE,
  PRIMARY KEY (promotion_id, service_id)
);

CREATE TABLE catalog.service_components (
  package_service_id UUID NOT NULL
    REFERENCES catalog.services(id) ON DELETE CASCADE,
  component_service_id UUID NOT NULL
    REFERENCES catalog.services(id) ON DELETE RESTRICT,
  quantity NUMERIC(10,2) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  PRIMARY KEY (package_service_id, component_service_id),
  CHECK (package_service_id <> component_service_id)
);

CREATE INDEX services_category_idx
  ON catalog.services (category_id);
CREATE INDEX promotion_services_service_idx
  ON catalog.promotion_services (service_id, promotion_id);
CREATE INDEX service_components_component_idx
  ON catalog.service_components (component_service_id, package_service_id);

CREATE VIEW catalog.service_discovery_v
WITH (security_invoker = true)
AS
SELECT
  service.id AS service_id,
  service.title,
  category.name AS category_name,
  service.keywords
FROM catalog.services AS service
JOIN catalog.categories AS category ON category.id = service.category_id
WHERE service.publication_status = 'approved';

CREATE VIEW catalog.approved_promotions_v
WITH (security_invoker = true)
AS
SELECT
  promotion.id AS promotion_id,
  relation.service_id,
  promotion.title,
  promotion.description,
  promotion.discount_type,
  promotion.discount_value,
  promotion.starts_at,
  promotion.ends_at
FROM catalog.promotions AS promotion
JOIN catalog.promotion_services AS relation
  ON relation.promotion_id = promotion.id
JOIN catalog.services AS service
  ON service.id = relation.service_id
WHERE promotion.publication_status = 'approved'
  AND service.publication_status = 'approved'
  AND (promotion.starts_at IS NULL OR promotion.starts_at <= now())
  AND (promotion.ends_at IS NULL OR promotion.ends_at > now());

CREATE OR REPLACE FUNCTION catalog.approved_service_details(
  requested_service_ids UUID[]
)
RETURNS TABLE (
  service_id UUID,
  title TEXT,
  description TEXT,
  category_name TEXT,
  keywords TEXT[],
  price NUMERIC(12,2),
  currency CHAR(3),
  duration_minutes INTEGER,
  buffer_before_minutes INTEGER,
  buffer_after_minutes INTEGER
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
  SELECT
    service.id,
    service.title,
    service.description,
    category.name,
    service.keywords,
    service.price,
    profile.currency,
    service.duration_minutes,
    service.buffer_before_minutes,
    service.buffer_after_minutes
  FROM catalog.services AS service
  JOIN catalog.categories AS category ON category.id = service.category_id
  CROSS JOIN business.profile AS profile
  WHERE service.id = ANY(requested_service_ids)
    AND service.publication_status = 'approved'
  ORDER BY array_position(requested_service_ids, service.id);
$$;

CREATE TRIGGER trg_categories_updated_at
  BEFORE UPDATE ON catalog.categories
  FOR EACH ROW EXECUTE FUNCTION business.set_updated_at();
CREATE TRIGGER trg_services_updated_at
  BEFORE UPDATE ON catalog.services
  FOR EACH ROW EXECUTE FUNCTION business.set_updated_at();
CREATE TRIGGER trg_promotions_updated_at
  BEFORE UPDATE ON catalog.promotions
  FOR EACH ROW EXECUTE FUNCTION business.set_updated_at();

CREATE TRIGGER trg_categories_audit
  AFTER INSERT OR UPDATE OR DELETE ON catalog.categories
  FOR EACH ROW EXECUTE FUNCTION business.audit_row_change('catalog.category');
CREATE TRIGGER trg_services_audit
  AFTER INSERT OR UPDATE OR DELETE ON catalog.services
  FOR EACH ROW EXECUTE FUNCTION business.audit_row_change('catalog.service');
CREATE TRIGGER trg_promotions_audit
  AFTER INSERT OR UPDATE OR DELETE ON catalog.promotions
  FOR EACH ROW EXECUTE FUNCTION business.audit_row_change('catalog.promotion');

COMMENT ON VIEW catalog.service_discovery_v IS
  'Complete approved catalog discovery payload: service_id, title, category_name, and keywords only.';
