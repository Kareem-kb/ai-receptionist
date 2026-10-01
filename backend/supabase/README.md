# Supabase database

The database has one source layout:

```text
supabase/
  config.toml
  schemas/       human-readable desired state
  migrations/    deployment history
  seed.sql       fictional Jeddah data for a dedicated demo project
  tests/         database acceptance checks
```

The numbered schema filenames define dependency order. For example,
`10_business.sql` runs before `20_catalog.sql`, because catalog records refer to
business-owned people and audit functions. The numbers are ordering prefixes,
not migration versions.

## Hosted demo project

The deployed demo uses a dedicated hosted Supabase project. Before applying
`seed.sql`, confirm that the project is empty or already contains the Naseem
demo clinic. The seed refuses to replace a different business profile.

Run the complete `seed.sql` in the hosted project's Supabase SQL Editor. It
creates the clinic catalog, four doctors, schedules, and the initial dashboard
Auth user. It does not create fake patients, appointments, conversations,
messages, or AI runs. After it succeeds, immediately change the demo owner's
password in **Authentication → Users**. Do not use this seed for a live clinic,
customer, staging, or production database.

## Optional clean local rebuild

Prerequisites:

- Docker Desktop is running.
- Supabase CLI is installed.
- The working directory is `backend/`.

This is destructive to the local Supabase database:

```bash
cd backend
supabase start
supabase db reset --local
supabase status -o env
```

`db reset --local` replays **every migration in `supabase/migrations/` in
timestamp order**, then loads `supabase/seed.sql`. All four migration files are
required; none of them is optional:

| Migration                                                  | Change                                                                               |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `20260725151951_initial_schema.sql`                        | Baseline: every table, view, function, trigger, policy                               |
| `20260906140000_add_dashboard_roles.sql`                   | Adds `business.people.dashboard_role`                                                |
| `20260906143000_remove_profile_whatsapp_account_id.sql`    | Drops `business.profile.whatsapp_account_id`                                         |
| `20260906150000_separate_doctors_from_dashboard_users.sql` | One-time `UPDATE` separating doctors from dashboard users, plus its CHECK constraint |

Never add `--linked` and never pass a production database
URL to the reset command.

Use the `API_URL`, `ANON_KEY`, and `DB_URL` printed by the status command for
the local backend and frontend environment files. Both applications must point
to this same local Supabase instance to use the seeded catalog data.

The seed creates a fictional demo clinic catalog:

```text
Business: Naseem Jeddah Medical Center
Timezone: Asia/Riyadh (Jeddah, Saudi Arabia)
```

The seed includes four doctors, SAR services, a package, active promotions,
opening and working hours, approved clinical rules, and approved knowledge.
It intentionally excludes authentication users, dashboard administrators,
patients, appointments, conversations, messages, and AI activity. Create and
link dashboard users separately. These records are only for a dedicated demo
project; never apply `seed.sql` to a live clinic, customer, staging, or
production database.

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
