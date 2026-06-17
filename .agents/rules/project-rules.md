---
trigger: always_on
---

This file contains the strict technical stack constraints, architectural boundaries, and scope limits for the WhatsApp AI Clinic Booking System. The AI must cross-reference this with GEMINI.md for behavior guidelines.

---

## Approved Tech Stack & Libraries

You are strictly limited to the following technology ecosystem. Do not suggest alternatives outside of this list unless explicitly asked.

- **Runtime & Language:** Node.js with strict TypeScript
- **Server Framework:** Express.js (or Fastify)
- **AI Orchestration:** `@langchain/core` and `@langchain/openai`
- **Primary LLM:** `gpt-4o-mini` (optimized for latency and tool-calling cost)
- **Database & Vector Store:** Supabase (PostgreSQL with `pgvector` enabled)
- **HTTP Client:** `axios` or native Node `fetch` (for outgoing WhatsApp API calls)
- **Hosting Environment:** Render or Railway (Managed platforms with automated SSL)

---

## Forbidden Infrastructure (Scope Creep Guardrails)

To ensure this MVP is shipped within the 2-4 week timeline, the following technologies are **completely banned** from this repository:

1. **NO Go or Python:** The entire application must remain a unified, single-service TypeScript repository. Do not split logic into microservices.
2. **NO Redis or Message Queues:** Store all active conversation memory and state directly inside PostgreSQL using standard relational tables or JSONB columns linked to the user's WhatsApp phone number.
3. **NO Custom Authentication:** If an admin/doctor dashboard is introduced, use Supabase Auth or Clerk. Do not write custom encryption or session tables.
4. **NO Unofficial WhatsApp Packages:** All interactions with users must use standard HTTPS requests sent directly to the official Meta WhatsApp Cloud API endpoint.

---

## Architecture & MVP Strategy

- **Single-Clinic Focus:** Design the entire system around a single-user / single-clinic flow. Do not over-engineer tables for multi-tenant SaaS or global scale.
- **The Core AI Workflow:**
  1. Receive incoming user text via secure HTTPS webhook from Meta.
  2. Send text to the LangChain layer.
  3. Perform RAG against local clinic documents stored in `pgvector` for service questions.
  4. Use LangChain Tool Calling to read/write doctor availability slots in PostgreSQL.
  5. Respond back to the user via a WhatsApp API POST request.

---

## Execution Phases

Adhere strictly to this development order. Do not skip ahead:
1. **Phase 1 (The Walking Skeleton):** An Express server deployed to Render that completes the Meta webhook handshake and echoes back basic text messages.
2. **Phase 2 (Database Schema):** Setting up Postgres tables for Doctors, Slots, and Bookings.
3. **Phase 3 (LangChain Tools):** Wiring the LLM directly to database execution scripts.
4. **Phase 4 (RAG Integration):** Building the vector ingestion pipeline for medical service documents.