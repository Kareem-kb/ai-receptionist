# AI Mind

An AI-powered clinic coordinator that serves WhatsApp and Instagram Direct Messages, with a shared secure booking and knowledge core that can support a future standalone website chat integration.

This project serves as a digital front desk, bypassing rigid forms and long phone queues to deliver instant, automated scheduling via the official Meta WhatsApp Cloud API.

## ✨ Features

- **Conversational Booking:** Patients interact via natural language to find doctors and book slots.
- **RAG-Powered Q&A:** Retrieves explanatory clinic policies and location information from PostgreSQL/pgvector. Structured Supabase catalog tables—not RAG—are authoritative for prices and offers.
- **Structured Sales & Care:** Quotes approved fixed outpatient prices exactly, renders active percentage or fixed-value promotions and package components, routes symptoms to whitelisted doctor expertise, and loads clinician-approved rules only after service resolution.
- **Automated Availability:** Uses LangChain tool-calling to read/write real-time doctor availability in Supabase.
- **Webhook Integration:** Securely receives and processes incoming messages via Meta's WhatsApp Cloud API.
- **Multi-channel Identity:** Links Instagram and website users to a verified WhatsApp identity before protected appointment actions.
- **Owner Insights:** Reports content-free AI activity, channel conversion, model usage, delivery health, and actual cost plus markup.
- **Dockerized:** Fully containerized for easy deployment to private servers.

Owner Insights labels provider spend as a usage-based estimate. GPT-5.4-mini is calculated at the standard rates of $0.75 per 1M uncached input tokens, $0.075 per 1M cached input tokens, and $4.50 per 1M output tokens. Configured external-message costs are included, then `BILLING_MARKUP_PERCENT` is applied; the default is 15.

## 🛠️ Technology Stack

- **Language:** TypeScript
- **Runtime:** Node.js (Express.js)
- **AI Orchestration:** LangChain (`@langchain/core`, `@langchain/openai`)
- **LLM:** OpenAI `gpt-5.4-mini` for tool selection and patient responses
- **Database:** Supabase (PostgreSQL + `pgvector`)
- **Package Manager:** `pnpm`

## Current System State

The receptionist now uses one AI provider and one model. OpenAI `gpt-5.4-mini`, configured with low reasoning and low verbosity, selects tools and writes the patient response. The former Gemini responder, second model call, internal response-plan draft, and Google AI credential have been removed.

The active graph is intentionally small: agent → tools when needed → agent → deterministic sanitizer → patient. Structured server tools still enforce emergency screening, service and doctor resolution, identity verification, slot validation, appointment ownership, explicit confirmation, and booking mutations. These safeguards remain outside the prompt so the model cannot bypass them.

Patient responses use the dominant conversation language, including formal Hijazi Arabic and English. The prompt and final sanitizer prevent repeated greetings, star characters, Markdown formatting, internal IDs, authorization tokens, and raw timestamps. Availability is shown for a requested date; the system searches for the earliest slot only when the patient explicitly asks for the earliest or soonest appointment.

## 🚀 Getting Started

### Prerequisites

1. **Node.js** (v22+)
2. **pnpm** (`corepack enable`)
3. A hosted **Supabase** project.
4. An **OpenAI API key** with access to `gpt-5.4-mini` and `text-embedding-3-large`.
5. **Docker** only when building the backend container or, in the future, running a local Supabase stack.
6. A **Meta Developer Account** only when enabling WhatsApp or Instagram.

### 1. Install the workspace

From the repository checkout:

```bash
cd ai-mind
corepack enable
pnpm install --frozen-lockfile
```

### 2. Create and connect Supabase

Create a project in the [Supabase Dashboard](https://supabase.com/dashboard). In the project, use **Connect** to copy a direct Postgres connection string or a session-pooler connection string. Session mode is the appropriate fallback when the development machine cannot reach the direct IPv6 endpoint. Do not use the transaction-pooler connection for this long-running Node.js backend.

Also copy the project URL and publishable key. The existing environment-variable names retain `ANON_KEY` for compatibility; they can contain the project's publishable key or its legacy anon key. Never put a secret key or `service_role` key in the frontend environment.

### 3. Configure the environment

Create local environment files:

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

For local development, set at least these values in `backend/.env`:

```bash
NODE_ENV=development
PORT=3000
BASE_URL=http://localhost:3000
SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
SUPABASE_ANON_KEY=YOUR_PUBLISHABLE_OR_LEGACY_ANON_KEY
DATABASE_URL=YOUR_FULL_POSTGRES_CONNECTION_STRING
OPENAI_API_KEY=YOUR_OPENAI_API_KEY
WEBSITE_CHAT_ALLOWED_ORIGINS=http://localhost:5173
BILLING_MARKUP_PERCENT=15
```

Generate separate secrets locally. Do not reuse one output for multiple settings:

```bash
printf 'IDENTITY_ENCRYPTION_KEY=%s\n' "$(openssl rand -base64 32)"
printf 'IDENTITY_HMAC_SECRET=%s\n' "$(openssl rand -hex 32)"
printf 'OTP_HMAC_SECRET=%s\n' "$(openssl rand -hex 32)"
printf 'WEBSITE_CHAT_SIGNING_SECRET=%s\n' "$(openssl rand -hex 32)"
printf 'CALENDAR_SIGNING_SECRET=%s\n' "$(openssl rand -hex 32)"
printf 'APPOINTMENT_ACTION_SECRET=%s\n' "$(openssl rand -hex 32)"
```

Copy each generated assignment into `backend/.env`. Then set the public frontend values in `frontend/.env`:

```bash
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_PUBLISHABLE_OR_LEGACY_ANON_KEY
```

`backend/.env.example` remains the complete reference for optional LangSmith, WhatsApp, Instagram, reminder-template, pricing, and production settings.

### 4. Build a new database and load starter data

Warning: the reset command drops or truncates application data. Run it only against a brand-new Supabase project or a disposable local/test database. Confirm that `SUPABASE_DATABASE_KEY` does not point to an existing staging or production database.

From the repository root:

```bash
pnpm --filter @ai-mind/backend catalog:validate
pnpm --filter @ai-mind/backend reset
pnpm --filter @ai-mind/backend ingest
```

These commands perform the complete current bootstrap:

- `catalog:validate` checks the temporary TSV catalog before any database write.
- `reset` creates the base schema, applies the appointment, security, analytics, and catalog SQL, seeds doctors, and imports the outpatient catalog.
- `ingest` embeds the explanatory Markdown knowledge into `clinic_documents` using `text-embedding-3-large`.

The reset script must finish with `Database reset, doctors, and outpatient catalog seeded successfully.` The ingestion script must finish with `Ingestion complete.` If either message is missing, treat setup as failed and inspect the preceding error.

This repository does not yet contain a complete Supabase CLI migration history or `supabase/config.toml`; the older base schema still lives in `backend/supabase/bootstrap/`. Therefore, `supabase start`, `supabase db reset`, and `supabase db push` are not currently substitutes for the project reset command. For an existing staging or production database, never run the reset command. Back up the database and apply reviewed forward migrations through the deployment process instead.

### 5. Create a dashboard user

This is an invite/admin-created application. In Supabase **Authentication → General Configuration**, turn off **Allow new users to sign up** and **Allow anonymous sign-ins**. Disabling the first setting ensures that only existing users can sign in even if someone calls the public Auth API directly; hiding a registration page is not a security boundary. See Supabase's [general Auth configuration](https://supabase.com/docs/guides/auth/general-configuration).

Create the user under **Supabase Dashboard → Authentication → Users**. Then run the following in the Supabase SQL Editor, replacing the email address:

```sql
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
  || '{"role":"admin"}'::jsonb
where email = 'admin@example.com';
```

Supported dashboard roles are `admin`, `staff`, and `clinician`. Authorization belongs in `app_metadata`/`raw_app_meta_data`, not user-editable `user_metadata`. To allow an admin to perform delegated clinical approvals, add `"clinical_approver": true` to that user's app metadata only after the clinic grants that responsibility.

Password recovery requires email delivery. Configure a production SMTP provider and test the reset email before launch; Supabase describes its built-in sender as best-effort and recommends custom SMTP for production in the [password Auth guide](https://supabase.com/docs/guides/auth/passwords#email-sending).

### 6. Run and verify the project

Start the backend and frontend together:

```bash
pnpm dev
```

The frontend is available at `http://localhost:5173`, the backend at `http://localhost:3000`, and the dashboard at `http://localhost:5173/dashboard`. The administration frontend intentionally does not expose a website chat page; the backend widget API remains available for a future standalone client integration.

In a second terminal, verify the backend and test the receptionist directly:

```bash
curl http://localhost:3000/
pnpm --filter @ai-mind/backend chat
```

The health request should return a JSON response with `"status":"ok"`. Exit the terminal receptionist with `exit` or `quit`.

### 7. Enable external messaging channels when needed

WhatsApp and Instagram are optional for local dashboard and terminal testing. To receive Meta webhooks locally, expose port 3000 with a trusted tunnel such as ngrok:

```bash
ngrok http 3000
```

Configure the HTTPS tunnel URL in Meta with these callbacks:

- WhatsApp: `/webhooks/whatsapp`
- Instagram: `/webhooks/instagram`
- Legacy WhatsApp compatibility: `/webhook`

Fill the matching Meta tokens, app secrets, page or phone identifiers, and verify tokens in `backend/.env`. Webhook POST requests are rejected unless their Meta signature matches the configured app secret. Appointment reminders require their approved utility templates. WhatsApp phone verification is optional: leave `WHATSAPP_AUTH_ENABLED=false` until the authentication template is approved. While disabled, the AI returns a safe unavailable message instead of attempting delivery. Set the flag to `true` only after configuring the approved authentication template name and language.

Completed visits can also receive an approved WhatsApp review-request template. In WhatsApp Manager, create English and Arabic versions of one utility template with a single body variable for the patient name. Keep the review link fixed in the approved template body. Suggested bodies are:

```text
Hello {{1}}, thank you for visiting us. We would appreciate your feedback:
https://g.page/r/Cf5mZFGUt07oEBM/review

مرحبًا أستاذ/ة {{1}}، سعدنا بخدمتك اليوم، ويسعدنا معرفة رأيك في تجربتك معنا.
الرابط: https://g.page/r/Cf5mZFGUt07oEBM/review
```

After Meta approves it, set `WHATSAPP_REVIEW_TEMPLATE_NAME`, `WHATSAPP_REVIEW_TEMPLATE_LANGUAGE`, and `WHATSAPP_REVIEW_TEMPLATE_LANGUAGE_AR` in `backend/.env`. The backend claims newly completed appointments and sends at 11:00 and 20:00 in Jeddah time (UTC+3); failed deliveries are released for the next run, while appointments completed before the migration are not back-messaged.

### 8. Run quality checks

```bash
pnpm build
pnpm lint
pnpm test
pnpm --filter @ai-mind/e2e exec playwright install
pnpm test:e2e
```

The E2E suite requires working backend and frontend environment files plus a valid Supabase test user. Use a disposable test database; do not point destructive or E2E workflows at production.

### Multi-channel configuration

Use `backend/.env.example` as the complete configuration reference. Provider identity encryption and lookup HMAC keys must be different secrets. A future website widget integration requires a signing secret and an explicit comma-separated origin allowlist; no widget UI is shipped in the administration frontend. Instagram additionally requires a connected Meta page, webhook token, app secret, and access token.

Database changes are forward-only and live under `backend/supabase/migrations/`. Supabase is the operational source of truth for services, prices, offers, packages, doctor profiles, care guidance, schedules, customers, and appointments. After setting identity secrets, run `pnpm --filter @ai-mind/backend backfill:customers` to link legacy appointments. Run `pnpm --filter @ai-mind/backend ingest` to populate explanatory knowledge, but do not use RAG for prices, provider eligibility, live availability, or clinic operations.

### Database authority and temporary seed data

Seed data is starter data used to create a usable database in a new, local, or test environment. It is not a second production database and it is not read by the receptionist during normal conversations.

The TSV files and review workbook under `backend/catalog/` are currently temporary bootstrap assets. They are still used for:

- validating the original catalog snapshot;
- importing that snapshot into a new or empty database;
- rebuilding local and test databases; and
- providing a reproducible fixture while the reset and catalog tests are being migrated.

Supabase is authoritative after the initial import. Routine production changes must be made through the authorized catalog dashboard and stored in Supabase. Do not edit the TSV files as a parallel catalog, and do not rerun an old snapshot against production: the importer treats a bundle as a complete snapshot and may retire records that are absent from it.

The TSV files will no longer be needed after all of the following are complete:

- local and test resets use isolated database fixtures or a sanitized SQL seed;
- catalog validation tests create their own fixtures;
- new environments can bootstrap from the maintained database migration and seed process; and
- Supabase backups or approved exports cover disaster recovery.

At that point, remove the TSV/XLSX bundle, its loader and importer, the `catalog:validate` and `catalog:import` scripts, and their dedicated tests. Until those replacements exist, deleting the files would break database reset, initial catalog import, and catalog validation tests.

Only approved catalog records and clinician-approved service rules are available to the receptionist. After bootstrap, manage catalog records in the dashboard rather than maintaining the TSV snapshot. `DATABASE_URL` is the primary PostgreSQL connection setting; `SUPABASE_DATABASE_KEY` remains a temporary compatibility fallback for existing deployments.

Authorized users can maintain the imported data at `/dashboard/catalog`. Admins manage services, immutable price versions, offers, package components, and doctor-routing profiles. Clinicians can review the same catalog and approve or retire care-guidance cards; an admin receives that clinical action only when `app_metadata.clinical_approver` is explicitly `true`. Every dashboard mutation is validated transactionally and recorded in append-only audit history.

### Building for Production (Docker)

The backend and frontend have separate production images. The frontend image serves the React SPA with Nginx, applies immutable asset caching and security headers, supports SPA route fallback, and proxies `/api` to the backend container.

```bash
docker build -f backend/Dockerfile -t ai-mind-backend .
docker build -f frontend/Dockerfile \
  --build-arg VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co \
  --build-arg VITE_SUPABASE_ANON_KEY=YOUR_PUBLISHABLE_OR_LEGACY_ANON_KEY \
  -t ai-mind-frontend .

docker network create ai-mind

docker run -d \
  --name ai-mind-backend \
  --network ai-mind \
  --restart unless-stopped \
  --init \
  --env-file backend/.env \
  ai-mind-backend

docker run -d \
  --name ai-mind-frontend \
  --network ai-mind \
  --restart unless-stopped \
  --publish 127.0.0.1:8080:8080 \
  ai-mind-frontend
```

Put the VPS host reverse proxy in front of `127.0.0.1:8080` and terminate HTTPS there. Do not expose the backend container separately unless Meta webhooks or another integration explicitly require a dedicated API hostname. The frontend image defaults to `BACKEND_UPSTREAM=http://ai-mind-backend:3000`; override that environment variable if the backend uses another container or address.

`VITE_*` values are compiled into the frontend bundle, so changing the Supabase project requires rebuilding the image. The Docker build fails when either required value is missing. Only a Supabase publishable/legacy anon key belongs in the frontend—never a secret or `service_role` key.

In Supabase Auth URL Configuration, set the production site URL and allow `https://YOUR_FRONTEND_HOST/reset-password` as a redirect URL. Disable new-user and anonymous sign-ups in General Configuration. Dashboard accounts are administrator-created; the application intentionally provides login and password recovery but no public registration page.

After deployment, verify:

```bash
curl -fsS http://127.0.0.1:8080/healthz
curl -I https://YOUR_FRONTEND_HOST/login
curl -fsS https://YOUR_FRONTEND_HOST/api/health
```

See [docs/FRONTEND_PRODUCTION_REVIEW.md](docs/FRONTEND_PRODUCTION_REVIEW.md) for the frontend audit, remaining risks, and release checklist.

## 🧪 Testing Architecture

We follow the **Testing Pyramid** industry standard to ensure high-quality, maintainable code:

### 1. Unit & Integration Testing (Vitest)

We use `vitest` for extremely fast, isolated testing of our code logic.

- **Backend:** Configured via `backend/vitest.config.ts` using the `node` environment. Run with `pnpm --filter @ai-mind/backend test`.
- **Frontend:** Integrated through `frontend/vite.config.ts` with jsdom and Testing Library. Run with `pnpm --filter @ai-mind/frontend test`.

### 2. End-to-End (E2E) Testing (Playwright)

We use Playwright to simulate real user behavior inside actual browser engines (Chromium, Firefox, WebKit).

- **Location:** The `e2e/` folder contains our overarching tests.
- **Authentication:** Browser-specific setup fixtures log into Supabase and store isolated sessions under `playwright-.auth/`, preventing a logout test in one browser from invalidating the other browser projects.
- **Automation:** The `playwright.config.ts` automatically boots up both the frontend and backend local servers and resolves the auth fixture dependency before running the suites.
- **Execution:** Run `pnpm test:e2e` for headless execution, or `pnpm --filter @ai-mind/e2e test:ui` for the trace viewer.

### 3. Continuous Integration (CI)

We use GitHub Actions to enforce code quality and stability on every pull request and push to the main branch.

- **Core CI:** The `.github/workflows/ci.yml` pipeline runs the backend and frontend builds, lints the codebase (ignoring generated artifacts), and executes all Vitest unit suites.
- **Playwright CI:** The `.github/workflows/playwright.yml` pipeline sets up the environment, installs browser binaries, and executes the full E2E dashboard suite against the local servers.

## 🗂️ Repository Architecture

- `frontend/src/features/` owns user-facing behavior, API access, types, and feature-only UI. Authenticated screens are grouped under `features/dashboard/`; `frontend/src/shared/` is reserved for primitives used across features.
- `backend/src/features/` owns product modules, including receptionist orchestration and its tool adapters. `backend/src/platform/` contains infrastructure, `backend/src/shared/` contains stable cross-feature contracts, and `backend/src/app/` composes routes and jobs.
- Operational entry points live in `backend/scripts/`, legacy clean-database SQL in `backend/supabase/bootstrap/`, and forward migrations in `backend/supabase/migrations/`.
- Dependencies flow `app → features → platform/shared`; platform and shared code must not import product features. Tests stay beside the code they verify, and code moves to shared only after it has at least two real consumers.

## 📖 Project Guidelines

For strict architectural constraints, MVP goals, and the execution roadmap, see [docs/PROJECT_GUIDELINES.md](docs/PROJECT_GUIDELINES.md).
