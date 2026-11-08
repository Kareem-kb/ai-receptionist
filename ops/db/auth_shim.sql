-- Self-hosted auth shim for the ai-receptionist databases (PRODUCTION-GRADE VARIANT).
--
-- Architecture: PostgreSQL runs on our own server; user authentication stays on
-- Supabase cloud. This file provides the only objects the declarative schemas
-- in backend/database/schemas/ expect from a Supabase-hosted database:
--
--   * roles: anon, authenticated, service_role
--   * auth schema with a minimal auth.users table
--   * auth.uid() resolving the JWT subject from request.jwt.claim.sub
--
-- auth.users here is a MIRROR of the Supabase Auth user list:
--   * business.people.auth_user_id references it (foreign key).
--   * Every user created through the Supabase admin API must also be inserted
--     here (id, email) before a business.people row links to it, or the FK
--     fails. The backend owns this sync; pre-existing users are backfilled
--     once during the migration runbook.
--
-- auth.uid() returns NULL for backend traffic (the backend connects directly,
-- with no JWT), which is the correct "no dashboard user is signed in" answer
-- for server-side operations. Dashboard RLS policies stay dormant; the
-- security model is server-only (see schemas/90_security.sql).
--
-- Idempotent: safe to re-run. Must be applied PER DATABASE (roles are
-- cluster-wide; the auth schema is not).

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

-- Mirror of Supabase Auth users: only the columns the application schemas
-- reference. Kept in sync by the backend when dashboard users are created
-- or deleted.
CREATE TABLE IF NOT EXISTS auth.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE
);

CREATE OR REPLACE FUNCTION auth.uid()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::UUID;
$$;

GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
