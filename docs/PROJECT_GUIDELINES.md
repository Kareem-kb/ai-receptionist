# WhatsApp AI Service-Business Booking System

## The Problem

Traditional clinic booking systems feel slow, confusing, and impersonal. Patients want a simple way to ask questions, understand their options, and book appointments through a natural conversation instead of rigid forms and phone queues.

## The Solution (Project Description)

An AI business coordinator that helps customers get approved information about services, find a qualified performing person, check live availability, and book through chat. The current reference deployment is a clinic, where customers are patients and performing people are doctors. The reusable database design also supports businesses such as salons without changing its core entities.

## The Goal

The original goal was a **Minimum Viable Product (MVP)** within a **3-week timeline** to present to clients. That scope has shipped. The focus was the core end-to-end user flow and a small operational footprint. Security, privacy, authorization, and failure-handling requirements are not optional “edge cases”; they are release criteria for every feature that handles patient data or changes appointments.

## Technology Stack & Libraries

- **Backend Runtime & Language:** Node.js with strict TypeScript
- **Backend Framework:** Express.js
- **Frontend Stack:** React, Vite, Tailwind CSS v4, Recharts
- **AI Orchestration:** LangChain with `@langchain/core`, `@langchain/openai`, and the configured responder model
- **Primary LLM:** `gpt-5.6-terra` with low reasoning and low verbosity
- **Database & Vector Store:** Supabase (PostgreSQL with `pgvector` enabled)
- **Authentication:** Supabase Auth (for the Admin Dashboard)
- **External Integrations:**
  - **WhatsApp API:** Official Meta WhatsApp Cloud API endpoint (HTTPS requests via `axios` or native `fetch`)
  - **Notifications API:** Optional future integration for email/SMS confirmation; WhatsApp is the current notification channel
- **Hosting Environment:** Docker-compatible deployment such as Render, Railway, or a managed private server with HTTPS

## Architecture & MVP Strategy

- **One Business per Database:** Each Supabase/PostgreSQL database belongs to exactly one business and contains exactly one location in the first release. The schema uses reusable terms, but it has no tenant, organization, membership, or separate location model.
- **Clinic Reference Deployment:** The current deployment is a clinic, but clinic-only structured rules live in the optional `clinical` schema rather than shaping the reusable core.
- **Simple Publication Model:** Catalog, clinical-rule, and RAG content has only `draft` or `approved` status. Runtime AI reads only approved rows. Any linked dashboard user may edit content and leave it approved for an immediate update or return it to draft for immediate removal; there is no second approval, replacement-version, or clinician-only workflow.
- **English Source of Truth:** English titles, descriptions, and documents are authoritative. Staff may add multilingual service keywords. Runtime AI translates requests and approved facts without creating translation tables or writing catalog content.
- **Simple Reservation Model:** A booking reserves one performing person. Rooms, equipment, capacity, holds, and pending-action tables are not part of the first release.
- **The Core AI Workflow:**
  1. Receive incoming user text via secure HTTPS webhook from Meta.
  2. Load the complete approved compact catalog from `catalog.service_discovery_v`. After the backend validates the returned count and removes it, the AI receives only `service_id`, English `title`, `category_name`, and staff-entered multilingual `keywords`.
  3. Resolve every service mentioned by the customer. A message requesting several services creates ordered request items, and resolved items remain stored while ambiguous items are clarified.
  4. Fetch full structured details only for the selected service IDs. Structured catalog, pricing, promotion, qualification, and availability data are authoritative.
  5. Retrieve only approved RAG chunks for long-form explanations, preparation instructions, FAQs, policies, or approved educational information. RAG never enumerates services and never overrides structured facts.
  6. Use server-controlled domain services or database functions to read availability and perform writes. The LLM may select only approved IDs returned by the server and never receives unrestricted database access.
  7. For several requested services, combine them into one sequential visit only when one bookable person is qualified and available for every service; otherwise use separate bookings.
  8. Create a booking only after explicit customer confirmation and atomically recheck service approval, person qualification, and availability.
  9. Respond through the official WhatsApp API.

## Guardrails & Constraints

These constraints still apply. The following are strictly prohibited:

- **NO Go or Python:** The codebase must remain entirely in TypeScript. We use a distinct `frontend/` and `backend/` folder structure, but it operates as a unified repository.
- **NO Redis or Message Queues:** Store active conversation memory and durable workflow state directly inside PostgreSQL. Use the planned `engagement.webhook_events` and `engagement.notification_jobs` tables for deduplication, atomic claims, retries, and delivery state; do not add another queue/outbox table without a later approved database change.
- **NO Custom Authentication:** Supabase Auth owns dashboard credentials, sessions, and authentication. Dashboard authorization comes from a matching `business.people.auth_user_id`, not from editable user metadata or a second authentication provider.
- **NO Unofficial WhatsApp Packages:** All interactions must use standard HTTPS requests sent directly to the official Meta WhatsApp Cloud API.

## Code Organization

- Keep the root workspace split into `backend`, `frontend`, and `e2e`; do not introduce another package layer without multiple package-level consumers.
- Organize product behavior by feature. Backend receptionist orchestration owns LangChain adapters, while domain services remain independent of LangChain configuration.
- Dependencies flow from `app` to `features` to `platform`/`shared`. Infrastructure and shared contracts must never import feature modules.
- Keep tests beside their source. Add a subfolder only for a distinct workflow with several related modules; otherwise prefer a shallow feature folder.
- Promote code to `shared` only after two real features consume it. Do not use shared folders as a holding area for code with unclear ownership.

## Execution Phases

1. **Phase 1 (Local AI & Knowledge Prototype):** Build approved-document ingestion with `pgvector` and expose a local Express API (`/api/chat`) to test structured-first answering plus approved RAG in isolation.
2. **Phase 2 (WhatsApp Webhook Skeleton):** Integrate the Meta WhatsApp Cloud API to handle the webhook handshake and connect incoming WhatsApp messages directly to our Phase 1 AI logic.
3. **Phase 3 (Reusable Booking Database):** Set up the domain schemas and tables defined in `docs/DATABASE_REFACTOR_PLAN.md`, including people, catalog, person-service qualifications, bookings, booking service lines, messaging, AI operations, and approved knowledge.
4. **Phase 4 (LangChain Tools & Actions):** Give the LLM narrow tools that call server-controlled domain services. Tools resolve approved service IDs, read qualified-person availability, and create confirmed bookings through validated transactions.
5. **Phase 5 (Management Dashboard):** Build a secure React SPA for linked dashboard users to manage current business data and view operations. Supabase Auth handles login; a `business.people` row linked through `auth_user_id` grants dashboard access.

## Security and Production Readiness Requirements

These requirements apply even during the MVP. A shortcut is acceptable only when it preserves the following invariants.

### Identity and authorization

- Meta webhook requests must be verified with `X-Hub-Signature-256` using a required, secret environment value. Missing configuration must fail closed at startup.
- Dashboard endpoints require a valid Supabase token whose `auth.uid()` matches `business.people.auth_user_id`. Any linked person may manage dashboard-visible content; an unlinked person cannot access the dashboard. Caller-supplied person IDs and editable user metadata never grant privileges.
- Booking tools must derive patient identity from a verified request principal, never from LLM-generated arguments or arbitrary request-body fields.
- Read, cancel, and reschedule operations must enforce patient ownership in the database query itself.
- The local `/api/chat` prototype must be removed from production builds or protected by explicit authentication and a fail-closed feature flag.

### Input validation and output safety

- Validate every HTTP and webhook payload at runtime with schemas (Zod is the project standard).
- Apply maximum lengths and safe character/enum constraints to message text, names, visit reasons, IDs, dates, and query parameters.
- Validate dates before conversion or database writes; reject invalid or out-of-range appointments.
- Escape all user-controlled text for its output format, including ICS/calendar fields and structured logs.
- Do not log message bodies, tokens, phone numbers, or other patient PII in normal application logs.

### Secrets and data protection

- Never use fallback secrets such as `secret`, empty strings, or development credentials in production code paths.
- Use dedicated secrets for distinct purposes (for example, webhook verification and calendar signing).
- Use TLS for database connections in production and verify encryption-at-rest, backup, and retention settings for Supabase.
- Keep service-role/database credentials server-side and out of browser bundles and logs.
- Configure retention in the backend/cleanup job rather than a database policy table: raw WhatsApp messages for four calendar months, completed service-request/AI-run records for one year, and audit events indefinitely. Customer and booking PII retention remains a separate deferred decision.

### Webhooks, jobs, and failure handling

- Webhook deduplication constraints must have unique ordered names and be applied by every provisioning path.
- Deduplication must distinguish pending, successful, and retryable failed events. Do not mark an event complete before its side effects succeed.
- Provider failures must be observable and retryable. A function that fails to deliver a message must not report success to its caller.
- Reminder and ingestion jobs must use atomic claims, idempotent writes, and a single-writer/atomic-generation strategy where concurrent execution could corrupt state.
- Startup must validate all required dependencies before the server listens. Readiness must reflect checkpoint, database, and provider dependencies that the application requires.

## Required Development Gates

Before merging or deploying a security-sensitive change:

- [ ] Backend and frontend tests pass.
- [ ] Backend build and frontend build pass.
- [ ] Backend and frontend lint pass without new errors.
- [ ] `git diff --check` passes.
- [ ] Security regression tests cover forged webhooks, replayed events, unauthorized dashboard access or metadata-based privilege escalation, cross-patient booking access, calendar-link expiry, provider failure, and duplicate reminders.
- [ ] The declarative schema files apply successfully to a clean database and through the provisioning/seed workflow.
- [ ] Logs are checked for accidental patient PII and secrets.

## Production Hardening Status

The five execution phases above describe the build history and are complete. Production
hardening was the next phase, and it is now largely implemented:

| #   | Item                                                                                                                             | Status                                                                                                                                                                                             |
| --- | -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Replace metadata-role authorization with the `auth.users` → `business.people.auth_user_id` relationship; remove fallback secrets | Done. Authorization reads the linked person record only, and a regression test asserts `app_metadata.role` grants nothing.                                                                         |
| 2   | Correct webhook deduplication, retries, reminders, and startup failures                                                          | Done. `engagement.webhook_events` ledger, `FOR UPDATE SKIP LOCKED` job claims, and startup schema validation in `pool.ts`.                                                                         |
| 3   | Strict input schemas, PII-safe logging, calendar escaping                                                                        | Done. Zod schemas on dashboard payloads, newline stripping before ICS interpolation, and telemetry tests asserting secrets never reach logs.                                                       |
| 4   | Deterministic provisioning and reset scripts                                                                                     | Done. Numbered declarative schemas in `backend/database/schemas/` are the single source of truth, and `ops/db/provision.sh` applies them in `config.toml` order, mirroring the release-gate order. |
| 5   | Green build/lint status and the security regression suite                                                                        | Done. `pnpm build`, `pnpm lint`, and `pnpm test` run in CI alongside a Playwright workflow.                                                                                                        |

Remaining open work is tracked per review rather than here. The Required Development Gates
above still apply, and the opt-in release gate
(`pnpm --filter @ai-receptionist/backend test:release-gate`) must pass against a disposable database
before a release.
