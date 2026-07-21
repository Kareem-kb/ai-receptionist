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
    'package_components_updated'
  ));

-- Existing drafts remain drafts. Publishing patient-facing medical guidance
-- requires the clinician-gated status transition in the dashboard API.
