-- Server-only domain security. Browser policies remain dormant until a future
-- reviewed schema/table grant deliberately exposes a management API surface.

ALTER TABLE business.profile ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.people ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalog.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalog.services ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalog.promotions ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalog.promotion_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalog.service_components ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduling.opening_hours ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduling.closures ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduling.person_working_hours ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduling.person_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduling.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduling.booking_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE engagement.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE engagement.verification_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE engagement.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE engagement.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE engagement.webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE engagement.notification_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE automation.service_request_sets ENABLE ROW LEVEL SECURITY;
ALTER TABLE automation.service_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE automation.ai_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge.document_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinical.service_rules ENABLE ROW LEVEL SECURITY;

CREATE POLICY dashboard_manage_categories
  ON catalog.categories
  FOR ALL TO authenticated
  USING ((SELECT business.is_dashboard_user()))
  WITH CHECK ((SELECT business.is_dashboard_user()));
CREATE POLICY dashboard_manage_services
  ON catalog.services
  FOR ALL TO authenticated
  USING ((SELECT business.is_dashboard_user()))
  WITH CHECK ((SELECT business.is_dashboard_user()));
CREATE POLICY dashboard_manage_promotions
  ON catalog.promotions
  FOR ALL TO authenticated
  USING ((SELECT business.is_dashboard_user()))
  WITH CHECK ((SELECT business.is_dashboard_user()));
CREATE POLICY dashboard_manage_promotion_services
  ON catalog.promotion_services
  FOR ALL TO authenticated
  USING ((SELECT business.is_dashboard_user()))
  WITH CHECK ((SELECT business.is_dashboard_user()));
CREATE POLICY dashboard_manage_service_components
  ON catalog.service_components
  FOR ALL TO authenticated
  USING ((SELECT business.is_dashboard_user()))
  WITH CHECK ((SELECT business.is_dashboard_user()));
CREATE POLICY dashboard_manage_knowledge_documents
  ON knowledge.documents
  FOR ALL TO authenticated
  USING ((SELECT business.is_dashboard_user()))
  WITH CHECK ((SELECT business.is_dashboard_user()));
CREATE POLICY dashboard_manage_knowledge_chunks
  ON knowledge.document_chunks
  FOR ALL TO authenticated
  USING ((SELECT business.is_dashboard_user()))
  WITH CHECK ((SELECT business.is_dashboard_user()));
CREATE POLICY dashboard_manage_clinical_rules
  ON clinical.service_rules
  FOR ALL TO authenticated
  USING ((SELECT business.is_dashboard_user()))
  WITH CHECK ((SELECT business.is_dashboard_user()));

REVOKE ALL ON SCHEMA business, catalog, scheduling, engagement, automation,
  knowledge, clinical
  FROM PUBLIC, anon, authenticated;

REVOKE ALL ON ALL TABLES IN SCHEMA business, catalog, scheduling, engagement,
  automation, knowledge, clinical
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA business, catalog, scheduling, engagement,
  automation, knowledge, clinical
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA business, catalog, scheduling,
  engagement, automation, knowledge, clinical
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION business.is_dashboard_user()
  TO authenticated;

GRANT USAGE ON SCHEMA business, catalog, scheduling, engagement, automation,
  knowledge, clinical
  TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON ALL TABLES IN SCHEMA business, catalog, scheduling, engagement, automation,
  knowledge, clinical
  TO service_role;
REVOKE UPDATE, DELETE ON business.audit_events FROM service_role;
GRANT USAGE, SELECT
  ON ALL SEQUENCES IN SCHEMA business, catalog, scheduling, engagement,
  automation, knowledge, clinical
  TO service_role;
GRANT EXECUTE
  ON ALL FUNCTIONS IN SCHEMA business, catalog, scheduling, engagement,
  automation, knowledge, clinical
  TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA business
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA catalog
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA scheduling
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA engagement
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA automation
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA knowledge
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA clinical
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA business
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA catalog
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA scheduling
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA engagement
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA automation
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA knowledge
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA clinical
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA business
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA catalog
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA scheduling
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA engagement
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA automation
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA knowledge
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA clinical
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA business
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA catalog
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA scheduling
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA engagement
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA automation
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA knowledge
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA clinical
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA business
  GRANT USAGE, SELECT ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA catalog
  GRANT USAGE, SELECT ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA scheduling
  GRANT USAGE, SELECT ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA engagement
  GRANT USAGE, SELECT ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA automation
  GRANT USAGE, SELECT ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA knowledge
  GRANT USAGE, SELECT ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA clinical
  GRANT USAGE, SELECT ON SEQUENCES TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA business
  GRANT EXECUTE ON FUNCTIONS TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA catalog
  GRANT EXECUTE ON FUNCTIONS TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA scheduling
  GRANT EXECUTE ON FUNCTIONS TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA engagement
  GRANT EXECUTE ON FUNCTIONS TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA automation
  GRANT EXECUTE ON FUNCTIONS TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA knowledge
  GRANT EXECUTE ON FUNCTIONS TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA clinical
  GRANT EXECUTE ON FUNCTIONS TO service_role;
