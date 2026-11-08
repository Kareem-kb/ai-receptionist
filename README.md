# AI Receptionist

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

Owner Insights labels provider spend as a usage-based estimate. GPT-5.6 Terra is calculated at the standard rates of $2.00 per 1M uncached input tokens, $0.20 per 1M cached input tokens, and $12.00 per 1M output tokens. Configured external-message costs are included, then `BILLING_MARKUP_PERCENT` is applied; the default is 15.

## 🛠️ Technology Stack

- **Language:** TypeScript
- **Runtime:** Node.js (Express.js)
- **AI Orchestration:** LangChain (`@langchain/core`, `@langchain/openai`)
- **LLM:** OpenAI `gpt-5.6-terra` for tool selection and patient responses
- **Database:** Supabase (PostgreSQL + `pgvector`)
- **Package Manager:** `pnpm`

## Current System State

The receptionist now uses one AI provider and one model. OpenAI `gpt-5.6-terra`, configured with low reasoning and low verbosity, selects tools and writes the patient response. The former Gemini responder, second model call, internal response-plan draft, and Google AI credential have been removed.

The active graph is intentionally small: agent → tools when needed → agent → deterministic sanitizer → patient. Structured server tools still enforce emergency screening, service and doctor resolution, identity verification, slot validation, appointment ownership, explicit confirmation, and booking mutations. These safeguards remain outside the prompt so the model cannot bypass them.

Patient responses use the dominant conversation language, including formal Hijazi Arabic and English. The prompt and final sanitizer prevent repeated greetings, star characters, Markdown formatting, internal IDs, authorization tokens, and raw timestamps. Availability is shown for a requested date; the system searches for the earliest slot only when the patient explicitly asks for the earliest or soonest appointment.

## 🚀 Getting Started

### Prerequisites

1. **Node.js** (v22+)
2. **pnpm** (`corepack enable`)
3. A hosted **Supabase** project.
4. An **OpenAI API key** with access to `gpt-5.6-terra` and `text-embedding-3-large`.
5. **Docker** only when building the backend container or, in the future, running a local Supabase stack.
6. A **Meta Developer Account** only when enabling WhatsApp or Instagram.

### 1. Install the workspace

From the repository checkout:

```bash
cd ai-receptionist
corepack enable
pnpm install --frozen-lockfile
```

### 2. Create and connect Supabase

Two independent services are involved. **Authentication** runs on Supabase
cloud; the **database** runs on our own PostgreSQL server.

For authentication, create a project in the
[Supabase Dashboard](https://supabase.com/dashboard) and copy its project URL
and publishable key. The existing environment-variable names retain `ANON_KEY`
for compatibility; they can contain the project's publishable key or its legacy
anon key. Never put a secret key or `service_role` key in the frontend
environment.

For the database, start the `ai-receptionist-db` container from
`ops/db/docker-compose.yml` and provision it with `ops/db/provision.sh` (step
4). `DATABASE_URL` points at that server. Because dashboard authorization is
resolved through `auth.users`, that database also needs the auth shim, which
`provision.sh` applies automatically.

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

### 4. Deploy the database

The database runs on our own PostgreSQL server. Start it from
`ops/db/docker-compose.yml` (PostgreSQL 17):

```bash
docker compose -f ops/db/docker-compose.yml up -d
```

Create `ops/db/.env` containing `AI_MIND_DB_PASSWORD=<secret>`, then provision:

```bash
./ops/db/provision.sh --database-dir backend/database
```

This applies, in order: the auth shim, every file listed in
`backend/database/config.toml`'s `schema_paths`, then `seed.sql`. See
[`backend/database/README.md`](backend/database/README.md) for the full schema
walkthrough and the provisioning reference.

Point the backend at it:

```text
backend/.env
  DATABASE_URL=postgres://postgres:<password>@<host>:5432/ai_receptionist
```

`seed.sql` creates a fictional Jeddah clinic, four doctors, realistic SAR
services, a package, promotions, hours, and approved clinical rules. It creates
no authentication users, patients, appointments, conversations, messages, or AI
runs, and it refuses to replace a profile belonging to a different business.

To create the first dashboard user, pass its **real** Supabase Auth UUID before
provisioning:

```bash
AI_MIND_OWNER_AUTH_ID=<supabase-auth-uuid> AI_MIND_OWNER_EMAIL=<email> \
  ./ops/db/provision.sh --database-dir backend/database
```

`AI_MIND_OWNER_AUTH_ID` must be the UUID Supabase issued — see step 5. A
generated UUID signs in but never authorizes.

To rebuild a scratch database, drop it and re-provision. The script skips any
database that already contains the domain schema:

```bash
docker exec -it ai-receptionist-db dropdb -U postgres ai_receptionist_dev
./ops/db/provision.sh --database-dir backend/database --databases ai_receptionist_dev
```

Never apply the demo seed to a live clinic, customer, staging, or production
database.

### 5. Create a dashboard user

This is an invite/admin-created application. In Supabase **Authentication → General Configuration**, turn off **Allow new users to sign up** and **Allow anonymous sign-ins**. Disabling the first setting ensures that only existing users can sign in even if someone calls the public Auth API directly; hiding a registration page is not a security boundary. See Supabase's [general Auth configuration](https://supabase.com/docs/guides/auth/general-configuration).

The catalog seed intentionally does not create an Auth user or store a password.
Create the first dashboard account in **Supabase Dashboard → Authentication →
Users**, then link its Auth user ID to an administrator record in
`business.people`. Dashboard authorization comes from the linked
`business.people.person_type`; `GET /api/dashboard/me` supplies the resulting
role to the frontend. Administrators can then add other administrators from the
dashboard settings page.

Password recovery requires email delivery. Configure a production SMTP provider and test the reset email before launch; Supabase describes its built-in sender as best-effort and recommends custom SMTP for production in the [password Auth guide](https://supabase.com/docs/guides/auth/passwords#email-sending).

### 6. Run and verify the project

You can start everything together:

```bash
pnpm dev
```

Or use three terminals from the repository root:

```bash
pnpm --filter @ai-receptionist/backend dev
pnpm --filter @ai-receptionist/frontend dev
pnpm --filter @ai-receptionist/backend chat
```

The frontend is available at `http://localhost:5173`, the backend at
`http://localhost:3000`, and the dashboard at
`http://localhost:5173/dashboard`. Exit the terminal receptionist with `exit`
or `quit`.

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

After Meta approves it, set `WHATSAPP_REVIEW_TEMPLATE_NAME`, `WHATSAPP_REVIEW_TEMPLATE_LANGUAGE`, and `WHATSAPP_REVIEW_TEMPLATE_LANGUAGE_AR` in `backend/.env`. The backend claims newly completed appointments and sends at 11:00 and 20:00 in the timezone stored in `business.profile` (`Asia/Riyadh` for the Jeddah demo); failed deliveries are released for the next run, while appointments completed before the migration are not back-messaged.

### 8. Run quality checks

```bash
pnpm build
pnpm lint
pnpm test
pnpm --filter @ai-receptionist/e2e exec playwright install
pnpm test:e2e
```

The E2E suite requires working backend and frontend environment files plus a valid Supabase test user. Use a disposable test database; do not point destructive or E2E workflows at production.

### Multi-channel configuration

Use `backend/.env.example` as the complete configuration reference. Provider identity encryption and lookup HMAC keys must be different secrets. A future website widget integration requires a signing secret and an explicit comma-separated origin allowlist; no widget UI is shipped in the administration frontend. Instagram additionally requires a connected Meta page, webhook token, app secret, and access token.

Database schema lives in `backend/database/schemas/` and is the single source
of truth; there are no migration files. The PostgreSQL server is the
operational source of truth for services, fixed prices, promotions, packages,
doctor profiles, approved clinical rules, schedules, customers, and
appointments.

### Database authority and demo seed data

`backend/database/seed.sql` is starter data for a dedicated demonstration
database. It is not a production database and is not read as a file
during normal conversations. After the seed is loaded, the receptionist reads
the resulting approved records from PostgreSQL like any other runtime data.

PostgreSQL remains authoritative. Routine business changes must be made through
the authorized catalog dashboard and stored in the database. Production data
must be created through the deployment and administration process, never by
running the local demo seed.

Only approved catalog records and clinician-approved service rules are available to the receptionist. After bootstrap, manage catalog records in the dashboard rather than maintaining the TSV snapshot. `DATABASE_URL` is the primary PostgreSQL connection setting; `SUPABASE_DATABASE_KEY` remains a temporary compatibility fallback for existing deployments.

Authenticated users linked to `business.people` can maintain the current declarative catalog at `/dashboard/catalog`. The page manages clinic hours, fixed-price services, package components, percentage or fixed promotions, supported professional routing fields, clinical service rules. Unsupported legacy price ranges, insurance rules, and age eligibility are not shown or inferred. Writes are validated and transactional, and no catalog screen changes the database schema.

### Building for Production (Docker)

The backend and frontend have separate production images. The frontend image serves the React SPA with Nginx, applies immutable asset caching and security headers, supports SPA route fallback, and proxies `/api` to the backend container.

```bash
docker build -f backend/Dockerfile -t ai-receptionist-backend .
docker build -f frontend/Dockerfile \
  --build-arg VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co \
  --build-arg VITE_SUPABASE_ANON_KEY=YOUR_PUBLISHABLE_OR_LEGACY_ANON_KEY \
  -t ai-receptionist-frontend .

docker network create ai-receptionist

docker run -d \
  --name ai-receptionist-backend \
  --network ai-receptionist \
  --restart unless-stopped \
  --init \
  --env-file backend/.env \
  ai-receptionist-backend

docker run -d \
  --name ai-receptionist-frontend \
  --network ai-receptionist \
  --restart unless-stopped \
  --publish 127.0.0.1:8080:8080 \
  ai-receptionist-frontend
```

Put the VPS host reverse proxy in front of `127.0.0.1:8080` and terminate HTTPS there. Do not expose the backend container separately unless Meta webhooks or another integration explicitly require a dedicated API hostname. The frontend image defaults to `BACKEND_UPSTREAM=http://ai-receptionist-backend:3000`; override that environment variable if the backend uses another container or address.

`VITE_*` values are compiled into the frontend bundle, so changing the Supabase project requires rebuilding the image. The Docker build fails when either required value is missing. Only a Supabase publishable/legacy anon key belongs in the frontend—never a secret or `service_role` key.

In Supabase Auth URL Configuration, set the production site URL and allow `https://YOUR_FRONTEND_HOST/reset-password` as a redirect URL. Disable new-user and anonymous sign-ups in General Configuration. Dashboard accounts are administrator-created; the application intentionally provides login and password recovery but no public registration page.

After deployment, verify:

```bash
curl -fsS http://127.0.0.1:8080/healthz
curl -I https://YOUR_FRONTEND_HOST/login
curl -fsS https://YOUR_FRONTEND_HOST/api/health
```

The GitHub workflows deploy the backend and frontend independently after a
successful push to `main`. Pull requests run build, lint, test, and Docker image
checks without changing the VPS. Production uses `api.stealthnode.link` for the
backend and `app.stealthnode.link` for the frontend. Both containers join the
private `ai-receptionist` Docker network, while the host publishes only loopback ports
for Nginx.

See [docs/FRONTEND_PRODUCTION_REVIEW.md](docs/FRONTEND_PRODUCTION_REVIEW.md) for the frontend audit, remaining risks, and release checklist.

## 🧪 Testing Architecture

We follow the **Testing Pyramid** industry standard to ensure high-quality, maintainable code:

### 1. Unit & Integration Testing (Vitest)

We use `vitest` for extremely fast, isolated testing of our code logic.

- **Backend:** Configured via `backend/vitest.config.ts` using the `node` environment. Run with `pnpm --filter @ai-receptionist/backend test`.
- **Frontend:** Integrated through `frontend/vite.config.ts` with jsdom and Testing Library. Run with `pnpm --filter @ai-receptionist/frontend test`.

### 2. End-to-End (E2E) Testing (Playwright)

We use Playwright to simulate real user behavior inside actual browser engines (Chromium, Firefox, WebKit).

- **Location:** The `e2e/` folder contains our overarching tests.
- **Authentication:** Browser-specific setup fixtures log into Supabase and store isolated sessions under `playwright-.auth/`, preventing a logout test in one browser from invalidating the other browser projects.
- **Automation:** The `playwright.config.ts` automatically boots up both the frontend and backend local servers and resolves the auth fixture dependency before running the suites.
- **Execution:** Run `pnpm test:e2e` for headless execution, or `pnpm --filter @ai-receptionist/e2e test:ui` for the trace viewer.

### 3. Continuous Integration (CI)

We use GitHub Actions to enforce code quality and stability on every pull request and push to the main branch.

- **Core CI:** The `.github/workflows/ci.yml` pipeline runs the backend and frontend builds, lints the codebase (ignoring generated artifacts), and executes all Vitest unit suites.
- **Playwright CI:** The `.github/workflows/playwright.yml` pipeline sets up the environment, installs browser binaries, and executes the full E2E dashboard suite against the local servers.

## 🗂️ Repository Architecture

- `frontend/src/features/` owns user-facing behavior, API access, types, and feature-only UI. Authenticated screens are grouped under `features/dashboard/`; `frontend/src/shared/` is reserved for primitives used across features.
- `backend/src/features/` owns product modules, including receptionist orchestration and its tool adapters. `backend/src/platform/` contains infrastructure, `backend/src/shared/` contains stable cross-feature contracts, and `backend/src/app/` composes routes and jobs.
- Operational entry points live in `backend/scripts/`. Declarative database files live in `backend/database/schemas/`, their apply order in `backend/database/config.toml`, and disposable demo data in `backend/database/seed.sql`. See [`backend/database/README.md`](backend/database/README.md).
- Dependencies flow `app → features → platform/shared`; platform and shared code must not import product features. Tests stay beside the code they verify, and code moves to shared only after it has at least two real consumers.

## 📖 Project Guidelines

For strict architectural constraints, MVP goals, and the execution roadmap, see [docs/PROJECT_GUIDELINES.md](docs/PROJECT_GUIDELINES.md).
