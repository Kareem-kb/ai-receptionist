# Supabase database

The database has one source layout:

```text
supabase/
  config.toml
  schemas/       human-readable desired state
  migrations/    deployment history
  seed.sql       sanitized local starter data
  tests/         database acceptance checks
```

The numbered schema filenames define dependency order. For example,
`10_business.sql` runs before `20_catalog.sql`, because catalog records refer to
business-owned people and audit functions. The numbers are ordering prefixes,
not migration versions.

## Clean local rebuild

Prerequisites:

- Docker Desktop is running.
- Supabase CLI is installed.
- The working directory is `backend/`.

This is destructive to the local Supabase database:

```bash
cd backend
supabase start
supabase db reset --local
```

`db reset --local` rebuilds the database from
`supabase/migrations/20260725151951_initial_schema.sql`, then loads
`supabase/seed.sql`. Never add `--linked` and never pass a production database
URL to the reset command.

To verify migration history:

```bash
cd backend
supabase migration list --local
```

## Making a schema change

1. Edit the appropriate canonical file in `supabase/schemas/`.
2. Start the local stack.
3. Generate a migration from the declarative diff.
4. Review the generated SQL.
5. Reset locally and run the acceptance tests.

```bash
cd backend

supabase db diff \
  --schema extensions,business,catalog,scheduling,engagement,automation,knowledge,clinical \
  -f <descriptive_name>

supabase db reset --local

supabase test db

supabase db diff \
  --schema extensions,business,catalog,scheduling,engagement,automation,knowledge,clinical
```

The final `db diff` should be empty. Commit the declarative file and its
generated migration together.

Use a manual migration only for data changes that a schema diff cannot express:

```bash
cd backend
supabase migration new <descriptive_name>
```

## Review-only dumps

These commands are useful for inspection, but their output is not a source of
truth:

```bash
cd backend
supabase db dump --local -f supabase/schema.generated.sql
supabase db dump --local --data-only -f supabase/seed.generated.sql
```

Generated files are ignored. Intentionally merge sanitized starter rows into
`seed.sql`, then remove the generated artifacts.

## Application connection

The backend uses `DATABASE_URL`. During the cutover it also accepts the old
`SUPABASE_DATABASE_KEY` variable as a temporary fallback. Prefer the Supabase
session pooler connection string for persistent backend traffic.

The backend validates these application-owned database objects at startup:

- `business.profile`
- `catalog.services`
- `scheduling.bookings`
- `engagement.customers`
- `automation.ai_runs`
- `knowledge.documents`

Supabase owns `auth`, `storage`, `realtime`, `vault`, and migration-history
schemas. Do not copy those objects into the application schema files.
