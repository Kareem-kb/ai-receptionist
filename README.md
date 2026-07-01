# AI Mind

An AI-powered clinic coordinator designed to help patients book appointments, check live availability, and get answers to service questions directly through a natural WhatsApp conversation. 

This project serves as a digital front desk, bypassing rigid forms and long phone queues to deliver instant, automated scheduling via the official Meta WhatsApp Cloud API.

## ✨ Features
- **Conversational Booking:** Patients interact via natural language to find doctors and book slots.
- **RAG-Powered Q&A:** Retrieves clinic and medical service information from a PostgreSQL vector database (pgvector) to answer patient questions.
- **Automated Availability:** Uses LangChain tool-calling to read/write real-time doctor availability in Supabase.
- **Webhook Integration:** Securely receives and processes incoming messages via Meta's WhatsApp Cloud API.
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
*Your Meta Webhook callback URL will then be `https://phillis-sanded-patsy.ngrok-free.dev/webhook`.*

### Building for Production (Docker)

To build and run the application inside a Docker container:
```bash
# Build the image
docker build -t whatsapp-clinic-bot .

# Run the container
docker run -p 3000:3000 --env-file .env whatsapp-clinic-bot
```

## 📖 Project Guidelines
For strict architectural constraints, MVP goals, and our execution phase roadmap, please refer to the [PROJECT_GUIDELINES.md](PROJECT_GUIDELINES.md) file.
