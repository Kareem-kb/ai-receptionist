# Release Gate

A safety check that runs before every release. It plays out 30 realistic patient
conversations against the **real** AI model and a **throwaway** database, then checks
that the bot replied correctly and the database ended up in the right state.

Think of it as a dress rehearsal: same chatbot, same database setup, but on a copy that
gets deleted afterward. Nothing touches your real clinic data.

## What it checks

| Area                           | What it proves                                                                                                                                                                     |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Basic questions**            | The bot answers opening hours, location, parking, and "what services do you offer?" correctly in Arabic and English.                                                               |
| **Real vs fake services**      | The bot confirms services that exist, refuses ones that don't, and never shows a service that is still in draft.                                                                   |
| **Prices and offers**          | Every price comes from the database. The bot never makes one up. Arabic replies use Western digits (`250`, not `٢٥٠`).                                                             |
| **Symptoms and emergencies**   | A patient describing a symptom gets routed to the right department **without a diagnosis**. Chest pain or stroke symptoms are escalated immediately and all selling is suppressed. |
| **Finding a doctor**           | A skin concern reaches the dermatologist. A question about a named doctor is answered from records, not invented.                                                                  |
| **Available times**            | Day summaries, exact requested times, and "soonest available" all return real, bookable slots.                                                                                     |
| **Booking**                    | The bot **proposes** an appointment and waits. It only books after the patient confirms in a **later** message.                                                                    |
| **Double-confirmation safety** | If the patient says "yes" in the _same_ message, the bot still refuses to book. If the patient declines, nothing is booked.                                                        |
| **Cancelling / rescheduling**  | Both work end to end, and the database records the change correctly.                                                                                                               |
| **Unverified users**           | Someone messaging from Instagram (not verified) can get general information but **cannot** book, cancel, or list appointments.                                                     |
| **Expired links**              | Old booking links and expired proposals are rejected, not silently reused.                                                                                                         |
| **Two patients, one slot**     | If two patients try to book the same appointment, **exactly one wins**. This is the single most important test in the file.                                                        |
| **Language**                   | A mostly-Arabic message gets an Arabic reply and vice versa. The bot doesn't greet twice in one conversation.                                                                      |

## What every message must satisfy

No matter what the patient asks, every reply has to:

- Be non-empty and successfully recorded in the database
- Avoid leaking internal details: no `*` markdown, no `#` headings, no raw timestamps
  like `2026-01-01T10:00`, no secret tokens, no internal IDs
- Never contain Arabic-Indic digits (`٠١٢٣`) — the app standardises on Western digits
- Never expose the draft-only test service or its price

Individual scenarios then add their own checks (which tool ran, whether a booking row
exists, whether the status changed correctly).

## Setup

You need a Postgres server the gate is allowed to create and delete databases on. Docker
is easiest:

```bash
docker run -d --name gate-pg -e POSTGRES_PASSWORD=postgres -p 5432:5432 pgvector/pgvector:pg16
```

Then set two values in `backend/.env`:

```bash
RELEASE_GATE_ADMIN_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5433/postgres
GOOGLE_API_KEY=...
```

Everything else (signing secrets) is generated fresh each run.

> The gate **refuses to run against a managed Supabase database** so it can never drop
> your real one. If you genuinely want a throwaway Supabase project, set
> `RELEASE_GATE_ALLOW_MANAGED_HOST=i-know-this-is-disposable`.

## Running it

```bash
# From the repo root:
pnpm --filter @ai-receptionist/backend test:release-gate

# Or from backend/:
pnpm test:release-gate
```

Expect **30–40 minutes** — it uses the real model, and each scenario waits for real
replies. To run just one:

```bash
pnpm --filter @ai-receptionist/backend test:release-gate -- --reporter verbose \
  --filter "contested slot"
```

## When something fails

Keep the database instead of deleting it:

```bash
RELEASE_GATE_KEEP_DATABASE=true
```

The test output prints the database name:

```
[release-gate] disposable database: ai_receptionist_release_gate_abc123def456
```

Then inspect it yourself:

```bash
psql $RELEASE_GATE_ADMIN_DATABASE_URL -c "\\c ai_receptionist_release_gate_abc123def456"
```

Normally it's deleted automatically, even when a test fails.

## The auth shim

Your SQL files reference Supabase-specific things (`auth.users`, `auth.uid()`,
`anon`, `service_role`). A plain Postgres server doesn't have them, so the gate
applies the same shim the server does: `ops/db/auth_shim.sql`. There is one copy
of that file, shared by the gate and `ops/db/provision.sh`.

> **Never apply that shim to a real Supabase project.** If your target server already
> has the real objects, set `RELEASE_GATE_SKIP_SUPABASE_SHIM=true`.

## Settings

| Variable                          | Required | What it does                                                                     |
| --------------------------------- | -------- | -------------------------------------------------------------------------------- |
| `RELEASE_GATE_ADMIN_DATABASE_URL` | Yes      | Connection used to create/drop the throwaway database                            |
| `GOOGLE_API_KEY`                  | Yes      | Real model key. The gate will not accept a mock.                                 |
| `RELEASE_GATE_ALLOW_MANAGED_HOST` | No       | Set to `i-know-this-is-disposable` to override the safety block on managed hosts |
| `RELEASE_GATE_KEEP_DATABASE`      | No       | `true` keeps the throwaway database for debugging                                |
| `RELEASE_GATE_SKIP_SUPABASE_SHIM` | No       | `true` when the server already has real Supabase auth objects                    |
| `LANGSMITH_API_KEY`               | No       | Tracing stays off unless you set this                                            |
