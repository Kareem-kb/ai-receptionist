-- DISPOSABLE TEST DATABASES ONLY.
--
-- The declarative schemas in supabase/schemas/ depend on objects that Supabase
-- owns: the auth schema, auth.users, auth.uid(), and the anon / authenticated /
-- service_role roles. A plain PostgreSQL instance (a local server, a Docker
-- pgvector image, or a CI service container) does not have them, so the release
-- gate applies this shim before the schema files.
--
-- Never run this against a Supabase project, a live clinic database, staging,
-- or production. Supabase already owns these objects there, and this file
-- deliberately creates weaker stand-ins.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
  END IF;
END
$$;

CREATE SCHEMA IF NOT EXISTS auth;

-- Only the columns the application schemas actually reference.
CREATE TABLE IF NOT EXISTS auth.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE
);

-- Supabase resolves the caller from the request JWT. The gate connects as the
-- database owner with no JWT, so this always returns NULL, which is the correct
-- "no dashboard user is signed in" answer for server-side traffic.
CREATE OR REPLACE FUNCTION auth.uid()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::UUID;
$$;

GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
