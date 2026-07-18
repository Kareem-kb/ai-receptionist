# WhatsApp AI Clinic Booking System

## The Problem
Traditional clinic booking systems feel slow, confusing, and impersonal. Patients want a simple way to ask questions, understand their options, and book appointments through a natural conversation instead of rigid forms and phone queues.

## The Solution (Project Description)
An AI clinic coordinator that helps patients get answers about medical services, find the right doctor, check live availability, and book appointments directly through chat. It acts like a digital front desk that can also reschedule, cancel, and route more complex cases to staff when needed, using real scheduling data to complete requests instantly.

## The Goal
The primary goal is to create a **Minimum Viable Product (MVP)** within a **3-week timeline** to present to clients. The focus is on the core end-to-end user flow and a small operational footprint. Security, privacy, authorization, and failure-handling requirements are not optional “edge cases”; they are release criteria for every feature that handles patient data or changes appointments.

## Technology Stack & Libraries
- **Backend Runtime & Language:** Node.js with strict TypeScript
- **Backend Framework:** Express.js
- **Frontend Stack:** React, Vite, Tailwind CSS v4, Recharts
- **AI Orchestration:** LangChain with `@langchain/core`, `@langchain/openai`, and the configured responder model
- **Primary LLM:** `gpt-5.4-mini` with low reasoning and low verbosity
- **Database & Vector Store:** Supabase (PostgreSQL with `pgvector` enabled)
- **Authentication:** Supabase Auth (for the Admin Dashboard)
- **External Integrations:**
  - **WhatsApp API:** Official Meta WhatsApp Cloud API endpoint (HTTPS requests via `axios` or native `fetch`)
  - **Notifications API:** Optional future integration for email/SMS confirmation; WhatsApp is the current notification channel
- **Hosting Environment:** Docker-compatible deployment such as Render, Railway, or a managed private server with HTTPS

## Architecture & MVP Strategy
- **Single-Clinic Focus:** The system is designed for one clinic, but it still serves multiple patients and staff users. Do not over-engineer for multi-tenant SaaS or global scale; do enforce patient ownership and staff authorization boundaries.
- **The Core AI Workflow:**
  1. Receive incoming user text via secure HTTPS webhook from Meta.
  2. Send text to the LangChain layer.
  3. Perform RAG against local clinic documents stored in `pgvector` for service questions.
  4. Use LangChain Tool Calling to read availability and create/update appointments in PostgreSQL.
  5. Respond back to the user via a WhatsApp API POST request.

## Guardrails & Constraints
To ensure the MVP is shipped within the 3-week timeline, the following are strictly prohibited:
- **NO Go or Python:** The codebase must remain entirely in TypeScript. We use a distinct `frontend/` and `backend/` folder structure, but it operates as a unified repository.
- **NO Redis or Message Queues:** Store active conversation memory and durable workflow state directly inside PostgreSQL. PostgreSQL-backed outbox, retry, deduplication, and job-claim tables are allowed when needed for reliability.
- **NO Custom Authentication:** Use Supabase Auth or Clerk if an admin/doctor dashboard is introduced.
- **NO Unofficial WhatsApp Packages:** All interactions must use standard HTTPS requests sent directly to the official Meta WhatsApp Cloud API.

## Code Organization

- Keep the root workspace split into `backend`, `frontend`, and `e2e`; do not introduce another package layer without multiple package-level consumers.
- Organize product behavior by feature. Backend receptionist orchestration owns LangChain adapters, while domain services remain independent of LangChain configuration.
- Dependencies flow from `app` to `features` to `platform`/`shared`. Infrastructure and shared contracts must never import feature modules.
- Keep tests beside their source. Add a subfolder only for a distinct workflow with several related modules; otherwise prefer a shallow feature folder.
- Promote code to `shared` only after two real features consume it. Do not use shared folders as a holding area for code with unclear ownership.

## Execution Phases
1. **Phase 1 (Local AI & RAG Prototype):** Build the vector ingestion pipeline for medical service documents (`pgvector`) and expose a local Express API (`/api/chat`) to test LangChain document retrieval and AI answering in isolation.
2. **Phase 2 (WhatsApp Webhook Skeleton):** Integrate the Meta WhatsApp Cloud API to handle the webhook handshake and connect incoming WhatsApp messages directly to our Phase 1 AI logic.
3. **Phase 3 (Booking Database Schema):** Set up Supabase Postgres tables for doctors, appointments, reminders, and booking constraints.
4. **Phase 4 (LangChain Tools & Actions):** Wire the LLM directly to the database by giving it "Tools" to read/write doctor availability slots and create real bookings.
5. **Phase 5 (Admin Dashboard):** Build a secure React SPA in the `frontend/` folder to display clinic KPIs, recent appointments, and doctor stats, powered by Supabase Auth and new read-only Express endpoints in the `backend/`.

## Security and Production Readiness Requirements

These requirements apply even during the MVP. A shortcut is acceptable only when it preserves the following invariants.

### Identity and authorization

- Meta webhook requests must be verified with `X-Hub-Signature-256` using a required, secret environment value. Missing configuration must fail closed at startup.
- Dashboard endpoints require a valid Supabase token and a server-controlled `staff` or `admin` role. User-editable profile metadata must never grant privileges.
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

### Webhooks, jobs, and failure handling

- Webhook deduplication migrations must have unique ordered names and be applied by every reset/provisioning path.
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
- [ ] Security regression tests cover forged webhooks, replayed events, role escalation, cross-patient booking access, calendar-link expiry, provider failure, and duplicate reminders.
- [ ] Database migrations run successfully on a clean database and through the reset/seed workflow.
- [ ] Logs are checked for accidental patient PII and secrets.

## Current Delivery Priority

The original five phases describe the product build history. The next phase is **Production Hardening**:

1. Fix server-controlled roles and remove all fallback secrets.
2. Make webhook deduplication, retries, reminders, and startup failures correct.
3. Add strict input schemas, PII-safe logging, and calendar escaping.
4. Make migrations deterministic and update reset/provisioning scripts.
5. Restore green backend build/lint status and add the security regression suite.

The MVP is complete only when the core user flow works **and** these production-hardening gates pass.
