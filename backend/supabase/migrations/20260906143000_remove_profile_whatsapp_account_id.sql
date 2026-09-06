-- WhatsApp routing belongs to server-only deployment configuration
-- (WHATSAPP_PHONE_NUMBER_ID), not the clinic profile.
ALTER TABLE business.profile
  DROP COLUMN whatsapp_account_id;
