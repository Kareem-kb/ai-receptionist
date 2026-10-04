-- Declarative source of truth, applied in config.toml order by
-- ops/db/provision.sh. Plain PostgreSQL: no Supabase-managed objects.

CREATE SCHEMA IF NOT EXISTS extensions;

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;
ALTER EXTENSION btree_gist SET SCHEMA extensions;

CREATE SCHEMA IF NOT EXISTS business;
CREATE SCHEMA IF NOT EXISTS catalog;
CREATE SCHEMA IF NOT EXISTS scheduling;
CREATE SCHEMA IF NOT EXISTS engagement;
CREATE SCHEMA IF NOT EXISTS automation;
CREATE SCHEMA IF NOT EXISTS clinical;
