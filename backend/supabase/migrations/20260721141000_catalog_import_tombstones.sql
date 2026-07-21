-- Preserve explicit dashboard removals when a later file catalog contains the same row.

CREATE TABLE private.catalog_import_tombstones (
  entity_type TEXT NOT NULL CHECK (entity_type IN ('doctor_profile', 'care_guidance')),
  entity_key TEXT NOT NULL,
  deleted_by TEXT,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (entity_type, entity_key)
);

ALTER TABLE private.catalog_import_tombstones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.catalog_import_tombstones FROM PUBLIC, anon, authenticated;

ALTER TABLE private.catalog_change_events
  DROP CONSTRAINT IF EXISTS catalog_change_events_entity_type_check;

ALTER TABLE private.catalog_change_events
  ADD CONSTRAINT catalog_change_events_entity_type_check CHECK (entity_type IN (
    'service', 'variant', 'price', 'offer', 'doctor_profile', 'care_guidance',
    'package', 'department'
  ));

ALTER TABLE private.catalog_change_events
  DROP CONSTRAINT IF EXISTS catalog_change_events_action_check;

ALTER TABLE private.catalog_change_events
  ADD CONSTRAINT catalog_change_events_action_check CHECK (action IN (
    'service_created', 'service_updated', 'service_deleted',
    'variant_created', 'variant_updated',
    'price_created', 'price_status_changed',
    'offer_created', 'offer_updated',
    'doctor_profile_created', 'doctor_profile_updated', 'doctor_profile_removed',
    'guidance_created', 'guidance_updated', 'guidance_deleted',
    'guidance_approved', 'guidance_retired',
    'package_components_updated',
    'department_created', 'department_updated', 'department_deleted'
  ));
