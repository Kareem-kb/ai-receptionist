-- Optional clinic-only structured rules. Non-clinical deployments omit this
-- file from schema_paths and omit the corresponding migration.

CREATE TABLE clinical.service_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id UUID NOT NULL
    REFERENCES catalog.services(id) ON DELETE CASCADE,
  rule_type TEXT NOT NULL CHECK (
    rule_type IN (
      'preparation', 'eligibility', 'restriction', 'aftercare', 'warning'
    )
  ),
  rule_text TEXT,
  rule_data JSONB NOT NULL DEFAULT '{}'
    CHECK (jsonb_typeof(rule_data) = 'object'),
  publication_status TEXT NOT NULL DEFAULT 'draft'
    CHECK (publication_status IN ('draft', 'approved')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    NULLIF(btrim(rule_text), '') IS NOT NULL
    OR rule_data <> '{}'::JSONB
  )
);

CREATE INDEX clinical_service_rules_service_idx
  ON clinical.service_rules (service_id);

CREATE VIEW clinical.approved_service_rules_v
WITH (security_invoker = true)
AS
SELECT
  rule.id AS rule_id,
  rule.service_id,
  rule.rule_type,
  rule.rule_text,
  rule.rule_data
FROM clinical.service_rules AS rule
JOIN catalog.services AS service ON service.id = rule.service_id
WHERE rule.publication_status = 'approved'
  AND service.publication_status = 'approved';

CREATE TRIGGER trg_clinical_rules_updated_at
  BEFORE UPDATE ON clinical.service_rules
  FOR EACH ROW EXECUTE FUNCTION business.set_updated_at();

CREATE TRIGGER trg_clinical_rules_audit
  AFTER INSERT OR UPDATE OR DELETE ON clinical.service_rules
  FOR EACH ROW EXECUTE FUNCTION business.audit_row_change(
    'clinical.service_rule'
  );

COMMENT ON SCHEMA clinical IS
  'Optional clinic-only module; omit this migration in non-clinical product templates.';
