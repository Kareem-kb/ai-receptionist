# AI Mind

An AI-powered clinic coordinator that serves WhatsApp, Instagram Direct Messages, and an embeddable website chat while sharing one secure booking and knowledge core.

This project serves as a digital front desk, bypassing rigid forms and long phone queues to deliver instant, automated scheduling via the official Meta WhatsApp Cloud API.

## ✨ Features
- **Conversational Booking:** Patients interact via natural language to find doctors and book slots.
- **RAG-Powered Q&A:** Retrieves clinic and medical service information from a PostgreSQL vector database (pgvector) to answer patient questions.
- **Automated Availability:** Uses LangChain tool-calling to read/write real-time doctor availability in Supabase.
- **Webhook Integration:** Securely receives and processes incoming messages via Meta's WhatsApp Cloud API.
- **Multi-channel Identity:** Links Instagram and website users to a verified WhatsApp identity before protected appointment actions.
- **Owner Insights:** Reports content-free AI activity, channel conversion, model usage, delivery health, and actual cost plus markup.
- **Dockerized:** Fully containerized for easy deployment to private servers.

## 🛠️ Technology Stack
- **Language:** TypeScript
- **Runtime:** Node.js (Express.js)
- **AI Orchestration:** LangChain (`@langchain/core`, `@langchain/openai`)
- **LLM:** OpenAI `gpt-4o-mini`
- **Database:** Supabase (PostgreSQL + `pgvector`)
- **Package Manager:** `pnpm`

## 🚀 Getting Started

### Prerequisites
1. **Node.js** (v20+ recommended)
2. **pnpm** (`corepack enable`)
3. **Docker** (if running via container)
4. A **Meta Developer Account** with a WhatsApp Cloud API App setup.
5. A **Supabase** project and an **OpenAI** API key.

### Installation

1. **Navigate to the project folder**:
   ```bash
   cd whatsapp-ai-clinic-scheduler
   ```

2. **Install dependencies**:
   ```bash
   pnpm install
   ```

3. **Configure Environment Variables**:
   Copy the example environment file and fill in your actual API keys.
   ```bash
   cp .env.example .env
   ```

### Running Locally

To run the server in development mode (with hot-reloading):
```bash
pnpm run dev
```

*Note: To test WhatsApp webhooks locally, you will need to expose your local server to the internet using Ngrok. You can run Ngrok with your static domain so the webhook URL remains the same:*
```bash
ngrok http --url=phillis-sanded-patsy.ngrok-free.dev 3000
```
*Your WhatsApp callback URL is `/webhooks/whatsapp` (the legacy `/webhook` path remains supported), Instagram uses `/webhooks/instagram`, and the public widget is available at `/chat`.*

### Multi-channel configuration

Use `backend/.env.example` as the complete configuration reference. Provider identity encryption and lookup HMAC keys must be different secrets. The website widget also requires a signing secret and an explicit comma-separated origin allowlist. Instagram additionally requires a connected Meta page, webhook token, app secret, and access token.

Database changes are forward-only in `backend/src/db/009_multichannel_analytics.sql` and `010_multichannel_fk_indexes.sql`. After setting identity secrets, run `pnpm backfill:customers` to link legacy appointments. Run `pnpm ingest` to populate the knowledge base. Detailed telemetry is kept for 90 days, daily rollups for 13 months, and LangGraph checkpoints for 24 hours.

### Building for Production (Docker)

To build and run the application inside a Docker container:
```bash
# Build the image
docker build -t whatsapp-clinic-bot .

# Run the container
docker run -p 3000:3000 --env-file .env whatsapp-clinic-bot
```

## 🧪 Testing Architecture

We follow the **Testing Pyramid** industry standard to ensure high-quality, maintainable code:

### 1. Unit & Integration Testing (Vitest)
We use `vitest` for extremely fast, isolated testing of our code logic.
- **Backend:** Configured via `backend/vitest.config.ts` using the `node` environment to safely mock database connections and test complex backend logic (like session expiration rules). Run with `cd backend && pnpm test`.
- **Frontend:** Integrated directly into `frontend/vite.config.ts`. We use the `jsdom` environment alongside `@testing-library/react` to render and test UI components (like the Sidebar layout) without needing a real browser. Run with `cd frontend && pnpm test`.

### 2. End-to-End (E2E) Testing (Playwright)
We use Playwright to simulate real user behavior inside actual browser engines (Chromium, Firefox, WebKit).
- **Location:** The `e2e/` folder contains our overarching tests.
- **Authentication:** We use a global setup fixture (`auth.setup.ts`) to securely log into Supabase before the tests run, storing the session in `playwright-.auth/user.json`.
- **Automation:** The `playwright.config.ts` automatically boots up both the frontend and backend local servers and resolves the auth fixture dependency before running the suites. 
- **Execution:** Run `cd e2e && pnpm test` for headless CI execution, or `pnpm run test:ui` for the visual trace viewer.

### 3. Continuous Integration (CI)
We use GitHub Actions to enforce code quality and stability on every pull request and push to the main branch.
- **Core CI:** The `.github/workflows/ci.yml` pipeline runs the backend and frontend builds, lints the codebase (ignoring generated artifacts), and executes all Vitest unit suites.
- **Playwright CI:** The `.github/workflows/playwright.yml` pipeline sets up the environment, installs browser binaries, and executes the full E2E dashboard suite against the local servers.

## 📖 Project Guidelines
For strict architectural constraints, MVP goals, and our execution phase roadmap, please refer to the [PROJECT_GUIDELINES.md](PROJECT_GUIDELINES.md) file.
