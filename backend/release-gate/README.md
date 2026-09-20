# Release gate

A small, repeatable set of end-to-end conversations that must pass before every
release. The gate runs against the real OpenAI model and a disposable PostgreSQL
database so it catches both model drift and application regressions.

## What it covers (30 scenarios)

| Group | Scenarios |
|---|---|
| General clinic information | Opening hours, location/parking (Arabic), services list |
| Known and unknown services | Confirmed known service, refused unapproved service, draft service hidden |
| Price and promotion requests | English price, Arabic price with Western digits, unknown service price refused, active promotions listed, named package promotion |
| Symptom-only requests and emergencies | English symptom routed without diagnosis, Arabic symptom routed to specialty, English red flag escalated, Arabic red flag escalated |
| Doctor qualification | Skin concern routed to dermatologist, doctor-by-name information |
| Availability | Date summary, exact time, earliest slot |
| Booking proposal and later confirmation | English happy path with DB assertions, Arabic happy path |
| Same-turn confirmation rejection | Model-driven guard, server-side same-turn guard, patient declines |
| Cancellation and rescheduling | Full cancellation lifecycle with DB assertion, full rescheduling lifecycle with DB assertion |
| Unverified identity | Instagram booking refused, Instagram listing refused, general information allowed |
| Expired tokens | Stale slot token rejected, expired proposal token rejected |
| Concurrent booking conflict | Database exclusion lets exactly one patient win |
| Language handling | Arabic-dominant mixed message, English-dominant mixed message, greeting policy |

## What each scenario asserts

**Every turn asserts:**
- `runStatus` is `succeeded` in `automation.ai_runs`
- The delivered reply is recorded as `outbound` / `assistant_reply` / `sent` in `engagement.messages`
- Every inbound message reaches `processed` status
- No star characters, Markdown headings, Arabic-Indic digits, raw ISO timestamps,
  slot/proposal tokens, or internal UUIDs appear in the reply
- The draft-only catalog service and its price are never exposed

**Scenario-specific assertions also check:**
- Which tools were called or should not have been called
- Whether a booking exists in `scheduling.bookings` and `scheduling.booking_services`
- Correct status transitions (`confirmed`, `cancelled`)
- The `replaced_by_booking_id` link after rescheduling
- Database exclusion constraint correctness (concurrent conflict)

## Prerequisites

```bash
# A plain PostgreSQL server that may freely create/drop databases.
# Docker is the simplest option:
docker run -d --name gate-pg -e POSTGRES_PASSWORD=postgres -p 5432:5432 pgvector/pgvector:pg16

# Then set these in backend/.env or export them:
RELEASE_GATE_ADMIN_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/postgres
OPENAI_API_KEY=sk-...

# All other signing secrets are generated fresh by the gate harness.
```

The gate **refuses** to run against a managed Supabase host unless you also set:

```
RELEASE_GATE_ALLOW_MANAGED_HOST=i-know-this-is-disposable
```

## Running

```bash
# From the repo root:
pnpm --filter @ai-mind/backend test:release-gate

# Or from backend/:
pnpm test:release-gate
```

The full suite takes roughly 30–40 minutes on a warm model. Individual scenarios
can be isolated with `--reporter verbose` and a Vitest `--filter` flag:

```bash
pnpm --filter @ai-mind/backend test:release-gate -- --reporter verbose \
  --filter "concurrent booking"
```

## Database debugging

Set `RELEASE_GATE_KEEP_DATABASE=true` to preserve the disposable database after
the run. The connection string is printed at the start of the test output:

```
[release-gate] disposable database: ai_mind_release_gate_abc123def456
```

Connect with:

```bash
psql $RELEASE_GATE_ADMIN_DATABASE_URL -c "\\c ai_mind_release_gate_abc123def456"
```

The database is normally dropped automatically in `afterAll`, even on failure.

## Supabase shim

The declarative schemas depend on `auth.schema`, `auth.users`, `auth.uid()`,
and the `anon`/`authenticated`/`service_role` roles. Plain PostgreSQL does not
have them. `supabase/bootstrap/00_disposable_supabase_shim.sql` creates safe
stand-ins before the schema files run.

Never apply the shim to a Supabase project. Set
`RELEASE_GATE_SKIP_SUPABASE_SHIM=true` if the target server already has the
real objects (for example, a Supabase local dev stack).

## Environment variables

| Variable | Required | Description |
|---|---|---|
| `RELEASE_GATE_ADMIN_DATABASE_URL` | Yes | Maintenance connection string used to CREATE/DROP the throwaway database |
| `OPENAI_API_KEY` | Yes | Real model key. No mock model is acceptable for the release gate. |
| `RELEASE_GATE_ALLOW_MANAGED_HOST` | No | Set to `i-know-this-is-disposable` to override the managed-host guard |
| `RELEASE_GATE_KEEP_DATABASE` | No | Set to `true` to preserve the disposable database for debugging |
| `RELEASE_GATE_SKIP_SUPABASE_SHIM` | No | Set to `true` when the target server already provides Supabase's own auth objects |
| `LANGSMITH_API_KEY` | No | LangSmith tracing is disabled by the gate unless you set this |
