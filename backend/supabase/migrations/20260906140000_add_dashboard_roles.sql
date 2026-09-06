-- Keep dashboard permissions separate from clinic job types. The declared owner
-- must already be an authenticated, linked dashboard user before this applies.
ALTER TABLE business.people
  ADD COLUMN dashboard_role TEXT;

ALTER TABLE business.people
  ADD CONSTRAINT people_dashboard_role_check
  CHECK (dashboard_role IS NULL OR dashboard_role IN ('owner', 'administrator', 'manager'));

DO $$
DECLARE
  owner_auth_user_id UUID;
BEGIN
  SELECT id
    INTO owner_auth_user_id
    FROM auth.users
   WHERE lower(email) = 'thought.kb@gmail.com';

  IF owner_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'Cannot assign dashboard owner: thought.kb@gmail.com does not exist in auth.users';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM business.people
     WHERE auth_user_id = owner_auth_user_id
  ) THEN
    RAISE EXCEPTION 'Cannot assign dashboard owner: thought.kb@gmail.com is not linked to business.people';
  END IF;

  UPDATE business.people
     SET dashboard_role = CASE
       WHEN auth_user_id = owner_auth_user_id THEN 'owner'
       ELSE 'administrator'
     END
   WHERE auth_user_id IS NOT NULL;
END $$;

ALTER TABLE business.people
  ALTER COLUMN dashboard_role SET DEFAULT 'manager';

CREATE UNIQUE INDEX business_people_single_owner_idx
  ON business.people (dashboard_role)
  WHERE dashboard_role = 'owner';
