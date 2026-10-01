# Database Requirements Specification

**Product:** AI receptionist & booking platform for outpatient clinics
**Prepared:** September 2026 · **Status:** For provider evaluation

---

## 1. Product Summary

An AI receptionist serving outpatient clinics (first deployment: a medical center in Jeddah, Saudi Arabia). Patients interact through WhatsApp and a website chat widget. The assistant:

- Answers clinic questions (policies, location, hours) from a staff-approved knowledge base using **semantic vector search**.
- Quotes prices **only** from a structured, approval-gated service catalog — never from free text — and applies active promotions and package components.
- Routes patient requests to **whitelisted doctor qualifications** (specialty, language, bookable status).
- Books, reschedules, and cancels appointments against doctor working hours with **hard double-booking prevention enforced in the database**.
- Verifies patient identity with OTP challenges; contact identifiers are stored only as keyed hashes and application-side ciphertext.
- Sends appointment reminders and post-visit review requests through a **database-backed scheduled job queue**.
- Records every AI run (model, payloads, tool calls, token counts) for observability and cost tracking.

Staff use a role-based admin dashboard (owner / administrator / manager) to manage the catalog, promotions, knowledge documents, clinical rules, and schedules, and to review conversations. Every dashboard-driven change is captured in an **append-only audit log** with before/after values and actor attribution.

Content is bilingual (Arabic/English). Single tenant per clinic.

## 2. Workload Profile

| Characteristic | Description |
|---|---|
| Primary pattern | OLTP: many small transactional reads/writes; strong consistency required for booking integrity |
| Vector search | Cosine similarity over 3072-dimension embeddings of approved knowledge chunks (thousands to low tens of thousands of vectors), always filtered to approved content |
| Job queue | Scheduled notification jobs claimed by workers with `FOR UPDATE SKIP LOCKED` |
| AI conversation state | Agent-framework checkpoint tables (Postgres checkpointer, LangGraph-compatible); highest write churn; threads expire after 24 h inactivity and are deleted, bounding growth |
| Audit | Append-only, trigger-captured JSONB change log |
| Not required | OLAP/analytics, read replicas, full-text search beyond vector + keyword arrays, multi-region |

## 3. Engine Requirements (hard requirements)

The database **must be genuine PostgreSQL** (14+; validated against 15/16-class servers). The schema depends on features that document databases or "Postgres-like" services do not provide:

| Category | Requirement |
|---|---|
| Extensions | `pgvector` (3072-dim vectors, cosine distance operator), `pgcrypto`, `uuid-ossp`, `btree_gist` — installable into a dedicated `extensions` schema |
| Constraints | CHECK/UNIQUE/FK with explicit `ON DELETE` behaviors; **GiST exclusion constraints over `tstzrange`** (double-booking prevention); partial unique indexes |
| Triggers | PL/pgSQL row triggers; **`DEFERRABLE INITIALLY DEFERRED` constraint triggers**; BEFORE triggers for timestamps and derived state |
| Functions | PL/pgSQL + SQL functions, `SECURITY DEFINER`, `FOR SHARE` locks, `FOR UPDATE SKIP LOCKED`, `RETURNS TABLE`/`SETOF`, window functions |
| Types | `UUID`, `JSONB` (with `jsonb_typeof` checks), `TEXT[]`, `NUMERIC(12,2)`, `TIMESTAMPTZ`, `TIME`, `DATE`, `BIGINT GENERATED ALWAYS AS IDENTITY`, range types |
| Row security | **RLS on all 26 domain tables**; role separation (`anon`, `authenticated`, `service_role`); explicit GRANT/REVOKE; `ALTER DEFAULT PRIVILEGES` |
| Views | `security_invoker = true` views as the only runtime read paths for RAG and approved-catalog data |
| Auth integration | The schema foreign-keys a platform auth users table (`auth.users`) and uses a current-user helper (`auth.uid()`), following common platform conventions. Providers that do not supply these natively require a lightweight shim (one already exists for vanilla PostgreSQL) |
| Connection model | Long-running Node.js backend holding a persistent pool (~10–20 connections) plus background workers. **Direct connections or session-mode pooling only** — transaction pooling is incompatible with session-level settings used for audit actor attribution |
| DDL freedom | Raw SQL DDL/DML must be fully available (ordered SQL files are the schema source of truth; no proprietary migration tooling), plus `CREATE DATABASE` rights for CI (see §7) |

## 4. Data Model

**7 domain schemas · 26 domain tables · 4 views · 16 SQL functions · 28 triggers · 8 RLS policies · 4 agent-managed checkpoint tables**

### 4.1 `business` — identity, configuration, audit (3 tables)

| Table | Purpose | Database-enforced business logic |
|---|---|---|
| `profile` | Singleton clinic profile: name, currency (SAR), timezone, address/map/parking text, booking horizon (days), slot interval (minutes) | Singleton row via `CHECK (id = 1)` |
| `people` | All humans: administrators, staff, **doctors** (bookable performers), technicians | Doctors can never hold dashboard accounts (CHECK); **exactly one owner** via partial unique index; dashboard role independent of job type; spoken-language array; `professional_data` JSONB |
| `audit_events` | Append-only log of every admin change with old/new JSONB and actor | Trigger raises on any UPDATE/DELETE; populated automatically by audit triggers on catalog, knowledge, clinical, booking, and profile tables; actor resolved from a session setting or the authenticated user |

### 4.2 `catalog` — services, prices, promotions (5 tables)

| Table | Purpose | Database-enforced business logic |
|---|---|---|
| `categories` | Service categories | Unique, non-blank names |
| `services` | Bookable services with **approved fixed prices**, duration, before/after buffers, keyword arrays for matching | `draft → approved` publication workflow; only approved services are quotable/bookable (enforced in views, functions, and booking triggers) |
| `promotions` | Percentage or fixed-amount discounts with optional validity window | Percentage ≤ 100; `starts_at < ends_at`; publication workflow |
| `promotion_services` | Promotion ↔ service applicability | Cascade deletes both directions |
| `service_components` | Package services decomposed into component services with quantities | Packages cannot contain themselves; components are delete-restricted while referenced |

Views expose only approved services and currently-active promotions. The AI quotes prices exclusively through these paths, so an unapproved or expired price cannot be surfaced even if the model tries.

### 4.3 `scheduling` — availability and bookings (6 tables)

| Table | Purpose | Database-enforced business logic |
|---|---|---|
| `opening_hours` | Clinic weekly hours (local time) | `start < end`; day-of-week bounds |
| `closures` | Closed dates with reasons | Date primary key |
| `person_working_hours` | Per-doctor weekly working hours | Cascade with person |
| `person_services` | Doctor ↔ service qualification whitelist | Composite PK |
| `bookings` | Appointments: status lifecycle (`confirmed / cancelled / completed / no_show`), reserved window including buffers, customer name snapshot, **phone stored only as HMAC hash + ciphertext**, replacement chain for reschedules | **GiST exclusion constraint prevents any overlap** of a performer's reserved windows while confirmed; deferred constraint trigger validates the whole booking graph at commit |
| `booking_services` | Ordered per-booking service lines with **price snapshotted at quote time**, per-line start/end and buffers | Lines must be sequential and gap-free; the booking interval must cover every line plus buffers; performer must be qualified and every service approved — all trigger-enforced |

**Atomic booking creation.** Bookings are created through a single SQL function that, in one transaction: locks the performer row (`FOR SHARE`), re-verifies service approval and performer qualification under lock, computes line timings and buffers, snapshots current prices, and inserts header + lines. Concurrent booking attempts cannot oversell a slot even under race conditions.

**Lifecycle automation.** Booking triggers keep the notification queue in sync automatically: confirming schedules a reminder 12 h before the visit; rescheduling or cancelling cancels and re-arms it; completing queues a review request.

### 4.4 `engagement` — patients, conversations, messaging (6 tables)

| Table | Purpose | Database-enforced business logic |
|---|---|---|
| `customers` | Patient identities; WhatsApp identifier stored as **unique keyed HMAC hash + ciphertext** | Hash and ciphertext must co-exist (CHECK); no plaintext identifiers |
| `verification_challenges` | OTP verification state per customer | Max 5 attempts, max 3 sends, expiry timestamp, status lifecycle (`pending/verified/expired/locked/failed`) — all CHECK-enforced |
| `conversations` | Chat sessions: status, primary intent, customer language, resolution | Status lifecycle; activity timestamps indexed |
| `messages` | Every inbound/outbound message: purpose (customer message, assistant reply, reminder, verification, fallback, status, review request), provider delivery status, JSONB provider payload | Unique provider message ID (webhook idempotency); retention index supporting the 4-month content policy |
| `webhook_events` | Idempotency ledger for provider webhooks | Unique provider event ID; `pending/processed/failed` |
| `notification_jobs` | Scheduled reminders and review requests | Unique per (booking, job type, scheduled time); status/attempt/sent consistency CHECKs; partial index on pending jobs for the due-queue |

Due jobs are claimed by workers through a `FOR UPDATE SKIP LOCKED` function — safe under multiple concurrent workers, no double sends.

> **File layout note:** `messages` and `notification_jobs` are `engagement` tables, but they
> are created in `supabase/schemas/50_automation.sql` next to the automation tables they
> feed — not in `40_engagement.sql`. Counting tables per schema file will undercount
> `engagement` by two.

### 4.5 `automation` — AI run tracking and request resolution (3 tables)

| Table | Purpose | Database-enforced business logic |
|---|---|---|
| `ai_runs` | One row per AI turn: model name, input/output JSONB payloads, tool calls, input/output token counts | Running rows must lack `completed_at`; finished rows must have it (CHECK); retention index for the 1-year cleanup |
| `service_request_sets` | A customer message's set of requested services being resolved | Expiry must exceed creation; completion timestamp maintained by trigger |
| `service_requests` | Individual mentioned services with match status (`unresolved / resolved / needs_clarification / not_found`) | `resolved` requires a selected service and selection timestamp; all other statuses forbid them (CHECK) |

### 4.6 `knowledge` — RAG content (2 tables + view + function)

| Table | Purpose | Database-enforced business logic |
|---|---|---|
| `documents` | Staff-authored knowledge (policies, FAQs, location info), optionally linked to a service or a person; content hash for change detection | `draft → approved` workflow; **deferred trigger: an approved document must have a complete chunk set** |
| `document_chunks` | Chunked text with **3072-dimension `pgvector` embeddings** | Unique (document, ordinal); cascade delete with document |

The `approved_chunks_v` view is the **only** runtime RAG source. It exposes a chunk only when its document is approved *and* any linked service is approved *and* any linked person is currently bookable — so unpublishing a service or making a doctor non-bookable instantly removes related content from AI answers, with no changes to knowledge data. A `match_approved_chunks()` SQL function performs cosine-distance top-K retrieval with optional service scoping.

### 4.7 `clinical` — optional clinical module (1 table)

| Table | Purpose | Database-enforced business logic |
|---|---|---|
| `service_rules` | Clinician-approved rules per service: preparation, eligibility, restriction, aftercare, warning — as text and/or structured JSONB | Approval workflow; must carry text or data; rules load only after service resolution; exposed exclusively through an approved-only view. Module is optional per deployment |

### 4.8 Agent conversation state (4 framework-managed tables)

`checkpoints`, `checkpoint_blobs`, `checkpoint_writes`, `checkpoint_migrations` — created and managed by the AI agent framework's Postgres checkpointer. Store per-thread conversation state. Threads inactive for 24 h are deleted by the application, bounding growth.

## 5. Security & Privacy Model

- **Defense in depth:** RLS enabled on every domain table; all privileges revoked from anonymous/authenticated roles by default; the backend connects with a service role; dashboard access is gated by a `SECURITY DEFINER` helper that checks the caller's person record and dashboard role.
- **PII minimization:** phone numbers and WhatsApp identifiers are never stored in plaintext — only keyed HMAC hashes (lookup) and application-side encrypted ciphertext (outbound sending). Customer names are stored as booking snapshots.
- **Data classification:** patient-adjacent PII plus health-adjacent content (symptom routing, clinical rules, conversation text). Encryption at rest and TLS in transit are mandatory.
- **Data residency:** EU (e.g., Frankfurt) or Middle East (e.g., Bahrain) regions preferred — Saudi patient data, PDPL considerations.
- **Auditability:** every catalog, knowledge, clinical, booking, and profile change is logged append-only with actor and before/after values; the audit table cannot be mutated even by the service role.
- **Retention:** message content is reviewed at 4 months; completed AI runs and request sets are purged at 1 year via batched, lock-safe SQL functions; bookings and audit events are retained as business records.

## 6. Capacity & Growth Estimates

Assumptions (adjust to actuals before contracting): one clinic; 1,000–3,000 patient conversations/month; 200–600 bookings/month; 50–200 catalog services; 50–500 knowledge documents (~2,000–10,000 chunks); 5–20 staff and doctors.

| Data area | Approx. row size | Growth | Notes |
|---|---|---|---|
| Catalog, people, schedules, clinical rules | 0.5–2 KB | Static-ish; < 10 MB total | Staff-edited |
| Knowledge chunks + embeddings | ~12.3 KB vector (3072 × 4 B) + ~1 KB text | 10,000 chunks ≈ **~150 MB**; re-embedded on document edits | Bounded by curation, not traffic |
| Messages + webhook events | 1–5 KB (JSONB payloads) | 5–30 MB/month | 4-month content retention |
| AI runs | 10–50 KB (payloads + tool calls) | 20–100 MB/month pre-retention | 1-year retention |
| Agent checkpoints | 20–100 KB per turn | **Bounded** — only active threads (24 h expiry); typically 50–500 MB steady state | Highest write churn, not highest storage |
| Bookings + lines + notification jobs | ~1 KB | < 5 MB/month | Retained |
| Audit events | 1–10 KB | Tracks admin activity; small | Append-only, retained |

**Summary sizing:**

- **Storage:** Year 1 total with indexes ≈ **1–5 GB**. A 10 GB plan carries comfortable headroom.
- **Compute:** 1–2 vCPU / 1–4 GB RAM suffices. Vector search over ≤ 10k rows is milliseconds; no analytical load.
- **Connections:** ≤ 50 concurrent (backend pool + background workers + occasional admin/CI).
- **Write throughput:** modest — peak tens of writes/second during clinic hours.

## 7. Environments & Lifecycle Requirements

| Environment | Requirement |
|---|---|
| **Production** | Managed instance; automated backups (≥ 7-day retention; PITR desirable); TLS; EU/ME region; storage/connection alerting; no inactivity pausing |
| **Test / CI** | The release gate provisions a **disposable database per run**: `CREATE DATABASE` from a maintenance connection, apply ~2,200 lines of declarative SQL schema + seed data, run end-to-end verification, drop the database. The provider must grant `CREATEDB` to the application role on a CI-reachable server, or offer cheap ephemeral instances / database branching. E2E UI tests additionally need a stable seeded test environment with test auth users |
| **Development** | Local Docker PostgreSQL with pgvector is acceptable; a hosted dev database is optional |

Schema evolution is file-based: ordered SQL files are the source of truth and migrations are generated from them. The provider must not impose proprietary migration tooling or restrict DDL.

## 8. Provider Question Checklist

1. Is this genuine PostgreSQL, and which versions are available? Can `pgvector`, `pgcrypto`, `uuid-ossp`, and `btree_gist` be installed into a custom schema?
2. Are GiST **exclusion constraints**, **deferrable constraint triggers**, `SECURITY DEFINER` functions, and `FOR UPDATE SKIP LOCKED` fully supported without restrictions?
3. Is Row-Level Security with custom database roles supported? Do you provide a built-in auth users table and `auth.uid()`-style helper, or must we supply a shim?
4. Connection options: direct vs. pooler — is **session mode** available? Max connections per tier?
5. Does the application role have `CREATEDB` for disposable CI databases? Do you offer database branching or ephemeral instances, and at what cost?
6. Storage and compute tiers, overage rates, and **behavior at free-tier limits** (throttle vs. pause — inactivity pausing is a dealbreaker for production)?
7. Backup retention, PITR availability and pricing, and which regions (EU/ME) are available?
8. Bandwidth/egress pricing and any connection or request caps?
9. Export: can we take a full `pg_dump` at any time without lock-in?
10. Compliance: encryption at rest, subprocessor list, and data-residency guarantees relevant to Saudi PDPL?

---

*Prepared for provider evaluation. Capacity figures are planning estimates based on the traffic assumptions in §6; the functional requirements in §3–5 are hard requirements.*
