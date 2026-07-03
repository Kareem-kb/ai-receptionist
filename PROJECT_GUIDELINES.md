# WhatsApp AI Clinic Booking System

## The Problem
Traditional clinic booking systems feel slow, confusing, and impersonal. Patients want a simple way to ask questions, understand their options, and book appointments through a natural conversation instead of rigid forms and phone queues.

## The Solution (Project Description)
An AI clinic coordinator that helps patients get answers about medical services, find the right doctor, check live availability, and book appointments directly through chat. It acts like a digital front desk that can also reschedule, cancel, and route more complex cases to staff when needed, using real scheduling data to complete requests instantly.

## The Goal
The primary goal is to create a **Minimum Viable Product (MVP)** within a **3-week timeline** to present to clients. The focus must be on core functionality and end-to-end user flow rather than complex edge cases or over-engineered infrastructure.

## Technology Stack & Libraries
- **Backend Runtime & Language:** Node.js with strict TypeScript
- **Backend Framework:** Express.js (or Fastify)
- **Frontend Stack:** React, Vite, Tailwind CSS v4, Recharts
- **AI Orchestration:** `@langchain/core` and `@langchain/openai`
- **Primary LLM:** `gpt-4o-mini` (optimized for latency and tool-calling cost)
- **Database & Vector Store:** Supabase (PostgreSQL with `pgvector` enabled)
- **Authentication:** Supabase Auth (for the Admin Dashboard)
- **External Integrations:**
  - **WhatsApp API:** Official Meta WhatsApp Cloud API endpoint (HTTPS requests via `axios` or native `fetch`)
  - **Notifications API:** External API for email and SMS confirmation
- **Hosting Environment:** Render or Railway (Managed platforms with automated SSL)

## Architecture & MVP Strategy
- **Single-Clinic Focus:** The entire system is designed around a single-user / single-clinic flow. Do not over-engineer tables for multi-tenant SaaS or global scale.
- **The Core AI Workflow:**
  1. Receive incoming user text via secure HTTPS webhook from Meta.
  2. Send text to the LangChain layer.
  3. Perform RAG against local clinic documents stored in `pgvector` for service questions.
  4. Use LangChain Tool Calling to read/write doctor availability slots in PostgreSQL.
  5. Respond back to the user via a WhatsApp API POST request.

## Guardrails & Constraints
To ensure the MVP is shipped within the 3-week timeline, the following are strictly prohibited:
- **NO Go or Python:** The codebase must remain entirely in TypeScript. We use a distinct `frontend/` and `backend/` folder structure, but it operates as a unified repository.
- **NO Redis or Message Queues:** Store all active conversation memory and state directly inside PostgreSQL.
- **NO Custom Authentication:** Use Supabase Auth or Clerk if an admin/doctor dashboard is introduced.
- **NO Unofficial WhatsApp Packages:** All interactions must use standard HTTPS requests sent directly to the official Meta WhatsApp Cloud API.

## Execution Phases
1. **Phase 1 (Local AI & RAG Prototype):** Build the vector ingestion pipeline for medical service documents (`pgvector`) and expose a local Express API (`/api/chat`) to test LangChain document retrieval and AI answering in isolation.
2. **Phase 2 (WhatsApp Webhook Skeleton):** Integrate the Meta WhatsApp Cloud API to handle the webhook handshake and connect incoming WhatsApp messages directly to our Phase 1 AI logic.
3. **Phase 3 (Booking Database Schema):** Set up Supabase Postgres tables for Doctors, Slots, and Bookings.
4. **Phase 4 (LangChain Tools & Actions):** Wire the LLM directly to the database by giving it "Tools" to read/write doctor availability slots and create real bookings.
5. **Phase 5 (Admin Dashboard):** Build a secure React SPA in the `frontend/` folder to display clinic KPIs, recent appointments, and doctor stats, powered by Supabase Auth and new read-only Express endpoints in the `backend/`.
