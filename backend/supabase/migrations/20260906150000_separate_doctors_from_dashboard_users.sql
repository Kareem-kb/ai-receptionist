-- Doctors are catalog and scheduling records, not dashboard users. Preserve the
-- doctor, appointment, and service records while removing any old login linkage.
UPDATE business.people
   SET auth_user_id = NULL,
       dashboard_role = NULL
 WHERE person_type = 'doctor'
   AND (auth_user_id IS NOT NULL OR dashboard_role IS NOT NULL);

ALTER TABLE business.people
  ADD CONSTRAINT business_people_doctors_not_dashboard_users
  CHECK (
    person_type <> 'doctor' OR (auth_user_id IS NULL AND dashboard_role IS NULL)
  );

CREATE OR REPLACE FUNCTION business.is_dashboard_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM business.people AS person
    WHERE person.auth_user_id = auth.uid()
      AND person.dashboard_role IS NOT NULL
  );
$$;
