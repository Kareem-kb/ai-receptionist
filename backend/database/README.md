# Database

The database runs on **our own PostgreSQL server**. Supabase is used for
**admin authentication only** — it is not the database, and no Supabase-managed
schema is required to exist here.

```text
database/
  config.toml    ordered file manifest (schema_paths)
  schemas/       the source of truth, applied in order
  seed.sql       fictional Jeddah data for a dedicated demo database
  tests/         database acceptance checks
```

`schemas/` is the **single source of truth**. There are no migration files.
Change the SQL file, re-provision, done.

---

## Provisioning

`ops/db/provision.sh` applies, in this order:

```text
ops/db/auth_shim.sql  ->  schemas (config.toml order)  ->  seed.sql
```

Run it on the server:

```bash
./provision.sh --database-dir /opt/ai-receptionist/db/database
```

| Flag                 | Default                               | Notes                                |
| -------------------- | ------------------------------------- | ------------------------------------ |
| `--database-dir DIR` | _(required)_                          | Path to a copy of `backend/database` |
| `--databases "a b"`  | `ai_receptionist ai_receptionist_dev` |                                      |
| `--container NAME`   | `ai-receptionist-db`                  |                                      |
| `--db-user USER`     | `postgres`                            |                                      |

Two optional environment variables link the first dashboard owner. Both are
skipped if either is unset:

```bash
AI_MIND_OWNER_AUTH_ID=<supabase-auth-uuid> AI_MIND_OWNER_EMAIL=<email> ./provision.sh ...
```

`AI_MIND_OWNER_AUTH_ID` **must** be the real Supabase Auth UUID. The frontend
presents a JWT whose `sub` claim is that UUID, and
`backend/src/platform/auth/auth.middleware.ts` matches it against
`business.people.auth_user_id`. A generated UUID signs in successfully but never
authorizes.

Safe to re-run: a database that already contains the domain schema is skipped.
To re-provision, drop the database explicitly.

> `provision.sh` reads the file order from `config.toml`'s `schema_paths`, so
> that list is the apply order. Adding a schema file means adding it there too.

---

## The auth mirror — the one Supabase-shaped thing

`auth` is **not** a Supabase-managed schema here. It is a two-column mirror
created by `ops/db/auth_shim.sql`:

```sql
auth.users (id UUID PRIMARY KEY, email TEXT UNIQUE)
auth.uid()  -- reads request.jwt.claim.sub
roles: anon, authenticated, service_role
```

Why a mirror is required: Supabase Auth (GoTrue) writes to _Supabase's_ Postgres.
There is no replication channel to an external server, so nothing will ever
appear in our `auth.users` unless we put it there.

The contract:

1. `business.people.auth_user_id` is a foreign key to `auth.users(id)`.
   Creating a dashboard user therefore requires the mirror row to exist first.
2. `POST /admin-users` in
   `backend/src/features/admin-users/admin-users.routes.ts` creates the user
   through the Supabase admin API and then inserts into `auth.users` and
   `business.people` in one statement, guarded with `WHERE NOT EXISTS` (not
   `ON CONFLICT` — on a real Supabase-hosted `auth.users` a NOT NULL violation
   fires before any unique conflict is evaluated).
3. `auth.uid()` returns `NULL` for all backend traffic, because the backend
   connects directly with no JWT. That is the correct "no dashboard user is
   signed in" answer, and it is why row-level security is dormant (below).
4. JWTs are validated by calling Supabase over HTTP, never via `auth.uid()`.

**The FK is load-bearing.** Without an `auth` schema,
`10_business.sql:22` fails, `business.people` never gets created, and every
later file fails with it.

---

## Schema overview

24 tables, 3 views, 13 functions, 24 triggers, 6 row-level security policies
across 7 schemas. Every table has RLS enabled.

| Schema       | Purpose                                                          |
| ------------ | ---------------------------------------------------------------- |
| `extensions` | Holds `btree_gist`, required by the booking exclusion constraint |
| `business`   | Configuration, people, audit trail                               |
| `catalog`    | Services, categories, promotions, packages                       |
| `scheduling` | Opening hours, qualifications, bookings                          |
| `engagement` | Customers, conversations, messages, notifications                |
| `automation` | AI run records and service-request tracking                      |
| `clinical`   | Optional clinic-only structured rules                            |

### `business`

- **`profile`** — a singleton. `id SMALLINT CHECK (id = 1)`; one row per
  database. Holds currency, timezone, booking horizon, slot interval.
- **`people`** — every human and clinic role. `person_type` is the clinic job
  (`administrator`, `staff`, `doctor`, `lab_technician`, `stylist`,
  `technician`, `other`); `dashboard_role` (`owner`, `administrator`, `manager`)
  is the dashboard permission and is independent of it. Doctors are
  scheduling records, never dashboard accounts, enforced by
  `business_people_doctors_not_dashboard_users`. Arbitrary per-doctor attributes
  live in the `professional_data` JSONB column (`department`, `rank`,
  `specialty`, `display_name_ar`, `expertise_en`, `expertise_ar`, …).
  A partial unique index allows at most one `owner`.
- **`audit_events`** — append-only history. `prevent_audit_event_mutation()`
  raises on any `UPDATE`/`DELETE`.

### `catalog`

- **`services`** — the bookable catalog. `publication_status` gates what the
  assistant may quote; only `approved` is visible at runtime.
- **`promotions`** / **`promotion_services`** — time-boxed discounts, filtered
  to approved services and a current window.
- **`service_components`** — package composition (`package_service_id` →
  `component_service_id`), with a self-reference guard.
- **Views** — `service_discovery_v` (the assistant's discovery payload),
  `approved_promotions_v` (currently-active promotions). Both are
  `security_invoker = true`, so they enforce the caller's own permissions rather
  than a definer's.
- **`approved_service_details(uuid[])`** — price/duration/buffer lookup,
  currency-joined from `business.profile`.

### `scheduling`

- **`opening_hours`, `person_working_hours`, `closures`** — availability input.
- **`person_services`** — which people may perform which services. This is what
  makes doctor routing and booking qualification work.
- **`bookings`** — a reservation holds `[reserved_from, reserved_until)`, which
  includes service buffers, so buffers block the performer just like the
  appointment does. A GiST exclusion constraint
  (`bookings_person_confirmed_time_excl`) makes overlapping confirmed bookings
  for the same person **impossible at the storage layer**, not by application
  logic. Phone numbers are stored hashed plus encrypted, never in plaintext.
- **`booking_services`** — the priced, time-boxed service lines of a booking.
- **`create_confirmed_booking(...)`** — the only sanctioned way to create a
  booking. It locks and rechecks approval, qualification and overlap in one
  transaction. `validate_booking_graph()` is a deferred constraint trigger that
  re-verifies the whole booking on commit.

### `engagement`

- **`customers`** — WhatsApp identity. `whatsapp_id_hash` plus
  `whatsapp_id_ciphertext`, with a CHECK that keeps both present or both absent.
- **`verification_challenges`** — OTP issuance. Bounded `attempts` (0-5) and
  `send_count` (1-3), so a challenge cannot be brute-forced or spammed.
- **`conversations`**, **`webhook_events`** — inbound state and provider event
  deduplication (`provider_event_id` is unique).
- **`messages`** — every inbound and outbound message with direction, purpose,
  delivery status and provider payload. Note: this table lives in
  `50_automation.sql`, see _Ordering_ below.
- **`notification_jobs`** — reminder and review-request queue, claimed with
  `FOR UPDATE SKIP LOCKED` via `claim_due_notification_jobs()`.
  `sync_booking_notification_jobs()` schedules and cancels them automatically
  from booking changes.

### `automation`

- **`ai_runs`** — one row per model invocation: status, model, input/output
  payloads, token counts. Completion timestamps are maintained by trigger so a
  run can never be non-terminal with a `completed_at`.
- **`service_request_sets`**, **`service_requests`** — the assistant's
  multi-turn "which services do you want" slot filling.
  _Currently unreferenced by application code; candidates for removal._

### `clinical`

- **`service_rules`** — structured preparation / eligibility / restriction /
  aftercare / warning rules. `approved_service_rules_v` exposes them only when
  both the rule and its service are approved.

---

## Cross-cutting mechanisms

**Audit.** Seven tables carry `business.audit_row_change('<entity>')`, which
writes the before/after row into `business.audit_events`.

- Set `app.actor_person_id` (a `business.people.id`) before writing to attribute
  the change to an actor. With it unset the trigger falls back to
  `auth.uid()`, which is always `NULL` server-side, so actor is `NULL`.
- `app.suppress_audit = 'on'` disables auditing. **It only applies when
  `session_user` is literally `postgres`** — connecting as a differently-named
  superuser silently produces a full audit trail for what should be a quiet
  operation.

**`updated_at`.** `business.set_updated_at()` is a `BEFORE UPDATE` trigger on
every mutable table.

**Row-level security is dormant, by design.** 6 policies exist, all calling
`business.is_dashboard_user()`. The backend connects
as the database owner (`service_role` is created `BYPASSRLS`), so RLS never
fires. The security model is server-only: Express routes and
`requireAdmin`/`requireRole` in `auth.middleware.ts` are the authorization
boundary. Do not add a browser-direct PostgREST/Storage/Realtime surface without
revisiting this — the policies are written but never exercised.

---

## Ordering

The numeric filename prefixes are the apply order, and `config.toml`'s
`schema_paths` must list them in the same order. `10_business.sql` precedes
`20_catalog.sql` because catalog rows reference business-owned people and the
shared audit functions.

**Known wart:** `engagement.messages` and `engagement.notification_jobs` are
defined in `50_automation.sql`, not `40_engagement.sql`. This is forced by
`messages.ai_run_id → automation.ai_runs(id)`: messages must load _after_
`ai_runs`, so they cannot simply move back. Splitting `50_automation.sql` into a
core-run file plus a messaging file would fix the grouping without breaking the
order.

---

## `seed.sql`

Creates a fictional demo clinic. **Demo databases only** — never a live clinic,
customer, staging, or production database.

- Refuses to run if `business.profile` already holds a different business.
- Sets `app.suppress_audit = 'on'` so seeding does not pollute the audit trail
  (see the `session_user` caveat above).
- Idempotent — every insert is `ON CONFLICT … DO UPDATE`.
- Creates the business profile, four doctors, SAR services, a package, active
  promotions, opening and working hours, and approved clinical rules.
- Creates **no** authentication users, patients, appointments, conversations,
  messages, or AI runs.

```text
Business: Naseem Jeddah Medical Center
Timezone: Asia/Riyadh (Jeddah, Saudi Arabia)
```

Dashboard users must be created and linked separately — see _The auth mirror_.

---

## Making a schema change

There is no diff-and-generate step. The file is the change.

1. Edit the relevant file in `schemas/`.
2. If you added a file, add it to `config.toml`'s `schema_paths` in the correct
   position.
3. Re-provision a scratch database and confirm it applies.
4. Run the acceptance tests.

```bash
docker exec -it ai-receptionist-db dropdb -U postgres ai_receptionist_dev
./provision.sh --database-dir /opt/ai-receptionist/db/database --databases ai_receptionist_dev
```

Because there is no migration history, **destructive changes are the normal
case**. Renaming or dropping a column in `schemas/` does not migrate existing
data. For anything touching rows that already exist, write an explicit
`ALTER`/`UPDATE`/`DELETE` step into `seed.sql`, or plan a one-off data script.

---

## Startup validation

`assertDatabaseReady()` in `backend/src/platform/database/pool.ts` runs at boot
and fails fast if any of these are missing:

- `business.profile`
- `business.people`
- `catalog.service_discovery_v`
- `scheduling.bookings`
- `scheduling.create_confirmed_booking` (checked by full signature via
  `to_regprocedure`)
- `engagement.customers`
- `automation.ai_runs`

---

## Not managed here

- **`public.checkpoints`, `checkpoint_blobs`, `checkpoint_writes`,
  `checkpoint_migrations`** — created at runtime by LangGraph's `PostgresSaver`
  when the backend boots. They are framework-managed, not declared here. The
  application role therefore needs `CREATE` on schema `public`, or
  `initializeCheckpointer()` throws and the backend will not start.
- **`storage`, `realtime`, `vault`, `graphql_public`** — Supabase services. Not
  used and not created here.
- **Authentication itself** — Supabase cloud. Verified over HTTP by
  `auth.middleware.ts`; mirrored locally only as described above.
