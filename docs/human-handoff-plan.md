# Human Handoff Plan

A plan for letting a patient ask for a human, pausing the AI, and letting a staff member take over the chat from the dashboard.

Status: draft for review. No code has been written.

---

## 1. Summary

Today every inbound message gets an AI reply. This feature adds one new path. When a patient clearly asks for a human, the system stops the AI for that conversation, tells the patient what is happening, and puts the chat in a queue that staff see on the dashboard. A staff member claims the chat and replies through the same channel the patient used. When the staff member ends the session, or after a period of inactivity, the AI takes over again.

The build stays small. It reuses the existing message pipeline, the existing dashboard polling pattern, the existing job runner, and the existing audit trail. No new infrastructure services are required.

---

## 2. How the system works today

These facts were verified by reading the code and the schema files. They are the foundation for every choice below.

**Message flow.** Meta sends webhooks to `backend/src/features/messaging/messaging.routes.ts`. Signature checks and rate limits run first. WhatsApp messages are buffered for 2 seconds per sender in `channels/whatsapp.ts`, then handed to `processChannelMessages` in `backend/src/features/receptionist/receptionist.service.ts`. That function is the single entry point for all three channels: WhatsApp, Instagram, and the website widget (`widget.routes.ts`).

**One turn, step by step.** `processChannelMessages` resolves the patient identity (`engagement.customers`), finds or opens a conversation (`engagement.conversations`), records the inbound messages (`engagement.messages`), creates an AI run row (`automation.ai_runs`), streams the LangGraph agent, sanitizes the reply, sends it through the channel's `sendText` function, records the outbound message, and closes the AI run. Every step writes to the database.

**The agent.** `backend/src/features/receptionist/agent/graph.ts` runs a small loop: model, tools when needed, model, deterministic sanitizer. Deterministic rules are injected as system messages, for example the pricing rule and the confirmation rule. A separate deterministic guard (`agent/input-guard.ts`) blocks prompt injection before the model runs. A care guidance service (`catalog/care-guidance.service.ts`) screens for emergencies with bilingual regex patterns.

**A handoff-shaped hook already exists.** When the agent hits its step budget, `receptionist.service.ts` catches `GraphRecursionError`, sends "I am handing you to our reception team", and records the run with resolution `needs_human`. The words exist. The machinery does not. Nothing pauses the AI and nobody is notified.

**Conversations recycle.** `getOrCreateConversation` in `platform/observability/telemetry.ts` reuses a customer's open conversation for 24 hours, then marks it `expired` and opens a new one. Any handoff state must respect this cycle.

**Messages are typed.** `engagement.messages` has `direction` (inbound, outbound), `purpose` (customer_message, assistant_reply, reminder, verification, fallback, status, review_request), and `status` (received, processing, processed, sent, delivered, read, failed, skipped). The `status` purpose and the `skipped` status exist in the schema but are unused by application code today. They are free slots for this feature.

**Dashboard.** The React dashboard polls every 30 seconds through `usePollingResource.ts`. Pages live in `frontend/src/features/dashboard/`. Navigation is a simple array in `DashboardSidebar.tsx`. Routes are declared in `DashboardLayout.tsx`. There are no WebSockets and no server-sent events anywhere in the repo.

**Auth and roles.** Supabase Auth verifies the JWT over HTTP. `platform/auth/auth.middleware.ts` matches the token to a row in `business.people` and exposes `dashboardRole` (owner, administrator, manager) and `personType`. Doctors are excluded from dashboard access by a database constraint. Route guards are `requireAuth`, `requireRole`, and `requireAdmin`. Row level security exists in the schema but is dormant. Express is the authorization boundary.

**Background jobs.** `backend/src/app/jobs.ts` starts cron jobs for reminders, review requests, and data retention. The reminder queue claims work with `FOR UPDATE SKIP LOCKED` through `claim_due_notification_jobs()`. This is the house pattern for safe work claiming.

**Audit.** `business.audit_events` is append-only. A trigger writes before and after row images. Setting `app.actor_person_id` attributes the change to a dashboard person.

**Database deployment.** There are no migration files. The SQL files in `backend/database/schemas/` are the source of truth, applied in order by `ops/db/provision.sh`. A database that already has the domain schema is skipped, so schema changes on a live database need an explicit one-off script. This matters for this feature and is covered in section 5.

---

## 3. Scope for the MVP

In scope:

- WhatsApp only for the first release. It is the primary channel per the README and the only channel where the system can always reach the patient again (the phone number is stored encrypted on the customer row).
- Deterministic detection of an explicit request for a human.
- A queue with claim, reply, and close actions on the dashboard.
- AI pause and resume with an inactivity timeout.
- Audit trail and basic guardrails.

Deferred, with reasons:

- Instagram. Agent replies need the recipient's Instagram scoped ID. That ID is not stored on the customer row today. It only exists inside raw webhook payloads in `engagement.webhook_events`. Extra work is needed to make replies reliable. Same webhook pattern as WhatsApp, so it is a small follow-up once recipient storage is decided.
- Website widget. The widget is a synchronous request and response today. A human reply can arrive minutes later, so the widget needs a pull endpoint and session handling. Doable with polling, but it is a second frontend surface. Phase 2.
- LLM-based intent detection as the primary trigger. Phase 2. See section 6.
- Transfer between agents, agent availability schedules, canned replies. Phase 2 or later.

This cut keeps the first release to roughly two to three weekends of work for one developer.

---

## 4. The handoff lifecycle

One conversation moves through five states. State lives in a new table, not in new `conversations.status` values. Reasons in section 7.

```
                 patient asks for a human
                          |
                          v
                     [queued] ---> no agent claims within the
                          |         escalation window: notify
                          |         patient, keep or close (D7)
                          v  agent claims
                     [claimed] ---> agent goes silent past the
                          |         inactivity limit: resume AI
                          v  agent sends first reply
                     [active]
                       |     ^
                       |     +--- patient keeps chatting
                       v
                 agent ends session, or inactivity limit
                          |
                          v
                     [closed]
                  reason: agent_ended | inactivity_timeout
                          | no_agent | conversation_expired
                          v
                    AI replies again
```

Rules that hold in every state:

- At most one open handoff per conversation. Enforced by a partial unique index in the database, not by application logic. This matches how the booking overlap constraint works in `scheduling.bookings`.
- While a handoff is queued, claimed, or active, the AI never replies in that conversation.
- While a handoff is active, only the assigned staff member can send messages through the dashboard path.

---

## 5. Database changes

All changes are additive except one CHECK constraint edit. New objects go in a new file, `backend/database/schemas/60_handoff.sql`, added to `schema_paths` in `backend/database/config.toml` after `50_automation.sql`. A separate file keeps the feature reviewable in one diff. It must come after 50 because the table references `engagement.messages`.

### New table: `engagement.handoffs`

```sql
CREATE TABLE engagement.handoffs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL
    REFERENCES engagement.conversations(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL
    REFERENCES engagement.customers(id) ON DELETE RESTRICT,
  channel TEXT NOT NULL
    CHECK (channel IN ('whatsapp', 'instagram', 'website')),
  source_message_id UUID
    REFERENCES engagement.messages(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'claimed', 'active', 'closed')),
  assigned_person_id UUID
    REFERENCES business.people(id) ON DELETE SET NULL,
  claimed_at TIMESTAMPTZ,
  first_agent_reply_at TIMESTAMPTZ,
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ,
  close_reason TEXT
    CHECK (close_reason IN (
      'agent_ended', 'inactivity_timeout', 'no_agent',
      'conversation_expired'
    )),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (status = 'queued'
      AND assigned_person_id IS NULL AND claimed_at IS NULL)
    OR (status = 'claimed'
      AND assigned_person_id IS NOT NULL AND claimed_at IS NOT NULL)
    OR (status = 'active'
      AND assigned_person_id IS NOT NULL AND claimed_at IS NOT NULL)
    OR (status = 'closed' AND closed_at IS NOT NULL)
  )
);
```

The CHECK constraints make invalid states unwritable, the same philosophy used by `ai_runs` and `service_request_sets`.

### Indexes

```sql
-- One open handoff per conversation, enforced by the database.
CREATE UNIQUE INDEX handoffs_one_open_per_conversation_idx
  ON engagement.handoffs (conversation_id)
  WHERE status IN ('queued', 'claimed', 'active');

-- Queue listing, oldest first.
CREATE INDEX handoffs_queue_idx
  ON engagement.handoffs (created_at, id)
  WHERE status = 'queued';

-- Agent workload: my active chats.
CREATE INDEX handoffs_assignee_idx
  ON engagement.handoffs (assigned_person_id, last_activity_at)
  WHERE status IN ('claimed', 'active');

-- The hot path: is this conversation in human mode?
CREATE INDEX handoffs_conversation_idx
  ON engagement.handoffs (conversation_id)
  WHERE status IN ('queued', 'claimed', 'active');

-- Retention cleanup of closed handoffs.
CREATE INDEX handoffs_retention_idx
  ON engagement.handoffs (closed_at, id)
  WHERE status = 'closed' AND closed_at IS NOT NULL;
```

### Trigger and audit

Add `business.set_updated_at()` and `business.audit_row_change('engagement.handoffs')` triggers, following the pattern in `10_business.sql` and `40_engagement.sql`. Backend code sets `app.actor_person_id` before agent-driven writes so the audit trail names the human who did it. System actions such as the timeout job leave the actor null.

### CHECK edit on `engagement.messages`

Two new purpose values: `human_agent_reply` for messages a staff member sends, and `handoff_notice` for system status messages such as "connecting you" and "a team member has joined". The `status` purpose exists but is unused and vague. Dedicated values keep insights queries clean.

```sql
ALTER TABLE engagement.messages
  DROP CONSTRAINT messages_purpose_check,
  ADD CONSTRAINT messages_purpose_check CHECK (purpose IN (
    'customer_message', 'assistant_reply', 'reminder',
    'verification', 'fallback', 'status', 'review_request',
    'human_agent_reply', 'handoff_notice'
  ));
```

The constraint name must be confirmed against the live database before writing the one-off script. The schema file `50_automation.sql` is edited the same way so fresh provisions match.

### Deployment note, important

`provision.sh` skips databases that already contain the domain schema. Deploying to the live database therefore needs a one-off SQL script that runs the `CREATE TABLE`, indexes, triggers, and the constraint ALTER by hand. Everything here is additive except the constraint swap, which is online and safe on a small table. Write that script as part of the feature, store it beside the schema change, and treat the schema file as the source of truth for fresh installs. This is the one part of the plan that touches production data and it should be reviewed by whoever operates the database.

### What was deliberately not added

No new columns on `engagement.conversations`. The conversation row stays about the AI conversation lifecycle. Handoff state is a separate concern with its own lifecycle, and one conversation can have several handoff episodes over time. The hot-path lookup is one indexed query against the partial index, which is cheap.

---

## 6. Intent detection

The trigger is a patient saying, in effect, "I want to talk to a human". Two mechanisms were considered.

**Option A, deterministic patterns only.** A new module `backend/src/features/handoff/handoff-intent.ts`, built like `input-guard.ts` and the emergency patterns in `care-guidance.service.ts`. Bilingual regex list covering explicit requests: "talk to a human", "real person", "agent", "customer service", "موظف", "أتكلم مع شخص", "بشري", and close variants. Checked in `processChannelMessages` before the agent runs.

- Pros: zero token cost, fully testable, cannot hallucinate, consistent with how the codebase already screens input deterministically.
- Cons: misses paraphrases. "This isn't working, I give up" might deserve a human but will not match.

**Option B, model-driven detection.** Add a `request_human_agent` tool the model can call when it judges the patient wants a human, plus a prompt rule describing when to use it.

- Pros: catches paraphrases and frustrated phrasing.
- Cons: costs a tool call round trip, depends on model judgment, harder to test, and a trigger-happy model could escalate routine messages.

**Recommendation: A now, B later.** Ship A in the MVP. The recursion-limit path already produces a `needs_human` outcome, which covers the worst AI failures. Add the tool in a fast follow once the queue exists and false positive rates can be measured from real data. This is a staged decision, and the staging is deliberate: detection quality is easy to improve later, but a wrong pause is visible to patients immediately.

### Avoiding false positives

The pattern list matches requests, not sentiments. "You are a robot" alone does not trigger. "I want to talk to a real person" does. Guard rails:

- Require an explicit request verb plus a human noun in the same message. Complain-only messages ("the bot is useless") do not match.
- Keep the list in one testable module with a table-driven test file, exactly like `input-guard.test.ts`.
- Log every match with the matched text in the AI run output payload so false positives can be audited and the list tuned. The `ai_runs.output_payload` JSONB already carries arbitrary metadata.
- Accept the known cost: a regex screen cannot read context. The care guidance module documents the same tradeoff and accepts false positives there because the safe direction is clear. Here the safe direction is also clear: connecting a frustrated patient to a human is never harmful, it only costs staff time.

### Telling the user what is happening

Detection happens before the model runs, so the AI never answers the handoff request. Instead the system sends one bilingual `handoff_notice` message through the existing `sendText` path: "Connecting you with our team. A team member will reply here shortly." with the Arabic equivalent. The notice is recorded in `engagement.messages` with purpose `handoff_notice`, so the transcript shows exactly what the patient was told.

---

## 7. User experience

The experience differs by channel, because the channels differ in kind.

**WhatsApp and Instagram.** The chat thread is the interface. The patient sees ordinary messages:

1. Patient: "I want to talk to a human."
2. System: "Connecting you with our team. A team member will reply here shortly." (sent immediately, purpose `handoff_notice`)
3. Silence from the AI. Patient messages during the wait are recorded and shown to staff, but get no automated reply.
4. Staff member replies from the dashboard. It arrives as a normal WhatsApp message from the clinic number.
5. When the staff member ends the session: "You were talking with our team member. I am here if you need anything else." (purpose `handoff_notice`). The AI is back.

No badges, no buttons, no in-thread state cards. WhatsApp text is the whole surface, and pretending otherwise would add work without adding clarity.

**Website widget, phase 2.** The widget polls a new endpoint for messages newer than its last seen ID while in human mode. The session token from `widget.routes.ts` already authenticates this. Deferred because it is a second surface.

**Wait-time messaging.** The first notice promises "shortly" and nothing more. If the queue is deep, a second notice after N minutes can set expectations: "Our team is still busy. You are in line." Keep it to at most two automated notices. More becomes noise.

**When no human is available.** After the escalation window (recommendation: 15 minutes, configurable) the job sends: "Our team is unavailable right now. Please call us at <clinic phone> or send another message and we will follow up." The clinic phone comes from `business.profile.phone`. The handoff then closes with reason `no_agent` and the AI resumes. This guarantees the patient is never left in a silent dead end. Whether the clinic is staffed outside opening hours is an open decision, see D6.

**Tone rules.** All notices follow the existing sanitizer style: plain text, no markdown, no emojis, bilingual, matching the patient's language via `detectLanguage`.

---

## 8. AI reply control

This is the heart of the feature. The rules, precisely:

**When the AI stops.** In `processChannelMessages`, after the conversation is resolved and inbound messages are recorded, before `createAiRun`, run the gate: one query for an open handoff on this conversation. If one exists, mark the inbound messages `processed`, touch `last_activity_at` on the handoff, and return without creating an AI run. The patient's message still appears in the transcript and in the staff inbox. No automated reply is sent.

**When the handoff request itself is detected.** Same gate location. If the message matches handoff intent and no open handoff exists, create the handoff row (status `queued`), send the connecting notice, mark inbound processed, and return. No AI run is created, so no tokens are spent and the AI cannot talk over the handoff.

**When the AI resumes.** Only when the open handoff transitions to `closed`. Closers:

- The assigned staff member clicks "End session" in the inbox. Reason `agent_ended`.
- The inactivity job finds no patient or staff activity for N minutes (recommendation: 30, configurable). Reason `inactivity_timeout`.
- The escalation job finds a queued handoff older than the window with no claim. Reason `no_agent`.
- The conversation was recycled by the 24 hour window while the handoff was open. Reason `conversation_expired`. The next inbound message creates a fresh conversation with no open handoff, so the AI replies. The job closes the stale row.

**Messages sent while a human is active.** They are stored, shown to staff, and never answered by the AI. If the patient sends a new handoff request while one is already open, nothing happens. The unique index makes a second open handoff impossible and the code treats it as a no-op.

**Preventing simultaneous replies.** Two races exist and both are handled.

Race 1: the handoff is created while an AI run is already in flight. The run started before the gate saw the handoff. Mitigation: after the stream completes and before `sendText`, re-check the gate. If a handoff became active mid-run, skip the send and record the generated reply as an outbound message with status `skipped`. The `skipped` status already exists in the schema and is unused, which is exactly what it was reserved for. The patient sees only the connecting notice, never a confusing AI answer after "connecting you".

Race 2: the inactivity job closes the handoff at the same moment the staff member sends a reply. Mitigation: the close query only closes rows whose `last_activity_at` is older than the limit, and the send path updates `last_activity_at` in the same transaction as the message insert. If the send wins, the handoff stays open. If the close wins, the send is rejected with 409 and the inbox shows the session ended. Either way there is exactly one writer.

**Single writer rule.** While a handoff is open, the dashboard send path is the only outbound writer for that conversation. The AI path is gated. Reminders and review requests are booking-driven and unrelated to the live chat, so they are out of scope for the gate. This should be verified against real traffic after launch, noted in section 16.

---

## 9. Multi-user management

**Queue and assignment.** All open handoffs sit in one queue, oldest first. There is no automatic assignment. Staff pick from the queue. This fits a clinic with a handful of dashboard users and avoids building load balancing nobody asked for.

**Claiming.** The claim is one conditional update:

```sql
UPDATE engagement.handoffs
SET status = 'claimed',
    assigned_person_id = $agent,
    claimed_at = now(),
    last_activity_at = now(),
    updated_at = now()
WHERE id = $handoffId
  AND status = 'queued'
RETURNING id;
```

If two agents claim at once, Postgres serializes the row update. One gets a row back, the other gets zero rows and the API returns 409. The inbox then refreshes and shows the chat as taken. No `SKIP LOCKED` batch machinery is needed for single-row claims. That pattern stays with the reminder job where it belongs.

**Workload visibility.** The inbox has two lists: the queue (all open handoffs, with wait time) and "mine" (claimed and active, with the last message and its age). Both are one indexed query each. A count badge on the sidebar item comes free from the queue query.

**Ownership transfer.** MVP: an agent releases a chat back to the queue (status back to `queued`, assignee cleared) or the administrator can close it. True agent-to-agent transfer is a phase 2 item. Release uses the same conditional update pattern with `WHERE assigned_person_id = $agent` so only the owner can release it.

**Who may claim.** Open decision D4 below. Recommendation: every dashboard role can claim in the MVP. The clinic is small, `business.people` already gates dashboard access, and a new role value would touch the auth middleware, the frontend, and the seed for no immediate benefit.

---

## 10. The agent inbox

One new dashboard page, built exactly like the calendar page:

- Route `/dashboard/inbox`, added in `DashboardLayout.tsx` and `DashboardSidebar.tsx`.
- Left: queue list and my active list, polled every 5 seconds with `usePollingResource` (the hook takes any interval; 30 seconds is too slow for live chat, 5 seconds is still just HTTP polling).
- Right: the selected conversation transcript, read from `engagement.messages` ordered by `created_at`, with inbound and outbound rendered distinctly and `handoff_notice` messages styled as system lines.
- Actions: claim, reply (text box, max 2000 characters like the widget), end session, release to queue.
- Wait time shown per queued item, computed from `created_at`.
- Bilingual labels via the existing i18n message files.

The transcript view reuses the dashboard's existing table and card components. No new UI library, no new state library.

---

## 11. Files to create and modify

### New backend files

| File | Purpose |
| --- | --- |
| `backend/database/schemas/60_handoff.sql` | Table, indexes, triggers, and the one-off deployment script reference. |
| `backend/src/features/handoff/handoff-intent.ts` | Deterministic bilingual detection of handoff requests. |
| `backend/src/features/handoff/handoff-intent.test.ts` | Table-driven tests for matches and false positives. |
| `backend/src/features/handoff/handoff.service.ts` | State machine: create, gate query, claim, release, reply, close, resume. Owns all SQL for the feature. |
| `backend/src/features/handoff/handoff.service.test.ts` | Unit and integration tests with a mocked pool, following `receptionist.service.test.ts`. |
| `backend/src/features/handoff/handoff.routes.ts` | Dashboard API: list queue, list mine, transcript, claim, release, reply, close. |
| `backend/src/features/handoff/handoff.routes.test.ts` | Supertest authorization and validation tests, following `dashboard.routes.test.ts`. |
| `backend/src/features/handoff/handoff.job.ts` | Cron job: inactivity resume and no-agent escalation, following `reminders.job.ts`. |

### Modified backend files

| File | Change | Why |
| --- | --- | --- |
| `backend/src/features/receptionist/receptionist.service.ts` | Insert the gate and the handoff trigger branch in `processChannelMessages`, plus the mid-run re-check before `sendText`. | The single choke point every channel already flows through. |
| `backend/src/features/messaging/channels/whatsapp.ts` | Export a small resolver so the handoff service can send to a conversation's customer through the right channel adapter. | Agent replies must reuse `sendWhatsAppMessage`, not duplicate it. |
| `backend/src/platform/observability/telemetry.ts` | Widen the `purpose` union in `recordOutboundMessage` to include the two new values. | Type-level alignment with the schema change. |
| `backend/src/app/dashboard.routes.ts` | Mount `handoffRouter`. | Consistent with the other dashboard routers. |
| `backend/src/app/jobs.ts` | Start the handoff job. | The established place for cron jobs. |
| `backend/database/config.toml` | Add `60_handoff.sql` to `schema_paths`. | Required by the provisioning contract. |
| `backend/src/platform/database/pool.ts` | Add `engagement.handoffs` to `assertDatabaseReady`. | Boot fails fast if the feature's table is missing, matching existing checks. |

### New frontend files

| File | Purpose |
| --- | --- |
| `frontend/src/features/dashboard/inbox/InboxPage.tsx` | The page: queue, transcript, actions. |
| `frontend/src/features/dashboard/inbox/inbox.api.ts` | API calls via `requestJson`, following `appointments.api.ts`. |
| `frontend/src/features/dashboard/inbox/inbox.types.ts` | Shared types, strict, no `any`. |

### Modified frontend files

| File | Change | Why |
| --- | --- | --- |
| `frontend/src/features/dashboard/DashboardSidebar.tsx` | Add the inbox item with a queue count badge. | Navigation. |
| `frontend/src/features/dashboard/DashboardLayout.tsx` | Add the lazy route. | Routing. |
| `frontend/src/i18n/messages/en.json`, `ar.json` | Inbox and notice strings. | Bilingual requirement. |

### Database tests

| File | Purpose |
| --- | --- |
| `backend/database/tests/` (new case) | Acceptance checks: CHECK constraints reject invalid states, the partial unique index blocks a second open handoff, the claim update is single-winner. |

Count: 9 new backend files, 7 modified backend files, 3 new and 3 modified frontend files, plus one database test. That is the whole build.

---

## 12. Tools and services

**Nothing new to buy or host.** The feature runs on what exists:

- Transport: none. WhatsApp and Instagram deliver patient messages by webhook and receive staff replies through the existing Cloud API senders. The dashboard polls. The website widget will poll in phase 2. WebSockets and SSE were considered and rejected for the MVP: no infrastructure for them exists, Express 5 handles polling fine at clinic scale, and the existing `usePollingResource` hook already solves refresh, visibility, and race handling. Revisit only if staff report missed messages or the widget ships and feels laggy.
- Queue storage: the new `engagement.handoffs` table. Project guidelines forbid Redis and external queues, and the `notification_jobs` pattern shows PostgreSQL handles this well.
- Notifications to staff: dashboard only for the MVP. A WhatsApp template message to staff phones is a strong fast follow because the sending infrastructure exists, but Meta template approval takes lead time and staff numbers are not stored anywhere yet. Email would add a new provider for little gain.
- Agent interface: the existing dashboard. No third-party inbox tool. A hosted tool (Intercom, Crisp) would be faster to shiny but would fork the patient conversation history into a second system, break the single-transcript property, and add a recurring cost. Rejected.
- New npm dependencies: zero.

---

## 13. Testing

**Unit (Vitest, mocked pool).**

- `handoff-intent.test.ts`: explicit matches in English and Arabic, near misses that must not match ("you are a robot", "the bot is useless", "I want a robot appointment"), mixed language messages, empty text.
- `handoff.service.test.ts`: state transitions and their guards, the gate query behavior, claim single-winner logic, close reasons, the mid-run suppression path, `last_activity_at` updates.
- Route tests: authorization (unauthenticated 401, wrong role behavior per D4), validation (empty message, overlong message, claim on a non-queued handoff returns 409), and that `app.actor_person_id` is set on agent-driven writes.

**Integration.**

- `receptionist.service.test.ts` additions: a handoff-request message produces a notice and no AI run. A message during an open handoff is recorded and answered by nobody. An in-flight run that finishes after a handoff opens sends nothing and records `skipped`. The recursion-limit path still works unchanged.
- Database acceptance tests in `backend/database/tests/`: constraint violations raise, the partial unique index blocks a second open handoff, closed handoffs are invisible to the gate query.

**End to end (Playwright).**

- Extend `e2e/tests/dashboard.spec.ts`: staff sees a queued handoff, claims it, sends a reply, sees it in the transcript, ends the session, and the chat leaves the active list.
- Patient-side WhatsApp delivery cannot be exercised in Playwright because Meta is external. Cover the send path with the integration tests and verify delivery manually against the sandbox number before release. State this limitation in the release notes.

**Edge cases with explicit tests.**

- Two agents claim the same chat: exactly one 409.
- Agent closes while patient message is in flight: message recorded, no reply, handoff closed.
- Inactivity job fires while the agent is typing: the send's transaction touches `last_activity_at` first, so the close is a no-op or the send gets 409. Both outcomes tested.
- Handoff open when the 24 hour conversation recycle hits: stale handoff closed with `conversation_expired`, next message starts clean.
- Dashboard closed mid-session: nothing breaks, the claim persists, the agent can resume from any browser, and the inactivity timeout still bounds the session.
- Send failure from Meta: message recorded with status `failed` and `failure_code`, inbox shows the failure, agent can retry.

---

## 14. Guardrails

- **Rate limits.** Inbound is already limited by `consumePatientAllowance` and the webhook limiters, and those run before the gate, so handoff mode inherits them. Add a modest per-agent send limit in the dashboard route (for example 30 messages per minute per agent) to bound damage from a runaway client.
- **Escalation timeout.** The no-agent window (recommendation 15 minutes) always produces a patient-facing message and a closed or still-queued handoff. The patient is never silently ignored.
- **Inactivity timeout.** 30 minutes of silence from both sides ends the human session and returns control to the AI with a short notice. Both values live in environment configuration, not hardcoded.
- **Audit trail.** Every state change lands in `business.audit_events` with the acting person attributed via `app.actor_person_id`. Agent-sent messages carry the sender's person ID in the outbound message `provider_payload` JSONB, because `engagement.messages` has no audit trigger and adding one would generate high-volume noise.
- **Privacy and retention.** Handoff transcripts are ordinary rows in `engagement.messages`, so the existing four month WhatsApp content retention applies unchanged. Closed handoff rows should be added to `automation.delete_expired_operational_data` style cleanup after one year, matching `ai_runs`. `business.audit_events` keeps handoff state changes indefinitely by design. Staff see patient names and message content in the dashboard, which is the same trust level the calendar already grants, but access should still be limited to dashboard users per D4.
- **WhatsApp messaging window.** Meta allows free-form replies only within 24 hours of the patient's last message. During an active handoff this is almost always satisfied. The escalation notice sent hours later might not be. If it fails, the failure is recorded and the patient still has the clinic phone number from earlier messages. Flag: confirm with the stakeholder that this residual risk is acceptable, or schedule the escalation notice to also use an approved template.
- **Fallback when no agent exists at all.** If no dashboard user is active (nights, weekends), the queue still works and the escalation notice still fires. The feature degrades to "AI pauses, patient gets a clear message with the clinic phone number", which is strictly better than today's behavior of an AI that cannot say "let me get a human".
- **Prompt hygiene.** The system prompt in `agent/prompts.ts` already forbids claiming a handoff that is not happening. Add one line: when the patient asks for a human, do not promise one, because the deterministic layer handles it before the model runs. This covers the phase 2 tool path and prevents the model from improvising handoff promises today.

---

## 15. Open decisions

These are presented, not resolved. Each has a recommendation and the reasoning. Confirm before build starts.

**D1. Which channel ships first?**
Options: WhatsApp only, WhatsApp plus Instagram, all three.
Tradeoff: Instagram needs recipient ID storage before agent replies work. The website widget needs a pull endpoint and session lifetime handling.
Recommendation: WhatsApp only. It is the primary channel, the only one with a stored reachable address, and it proves the whole flow. Instagram and the widget follow in that order.
Needs answer: yes or no on WhatsApp-only for v1.

**D2. Handoff state location.**
Options: new `engagement.handoffs` table, or new values on `engagement.conversations.status`.
Tradeoff: the table adds a join and a file. Status values are simpler to query but conflate two lifecycles, break the existing CHECK semantics, and cannot represent multiple handoff episodes per conversation.
Recommendation: the new table. It matches how the codebase already separates `ai_runs` from conversations, and the partial unique index gives a stronger guarantee than application checks.
Needs answer: confirm the table approach.

**D3. Who can claim handoffs?**
Options: every dashboard role, or a new role or flag on `business.people`.
Tradeoff: everyone is zero code. A new role is precise but touches auth middleware, frontend, and provisioning.
Recommendation: every dashboard role for the MVP. Revisit when a second clinic location or dedicated support staff exists.
Needs answer: confirm, and name who will actually staff the queue.

**D4. Staffing hours and the no-agent window.**
Options: always-on queue with the 15 minute escalation notice, or gate handoff creation to opening hours and let the AI keep answering at night with a "call us in the morning" style reply.
Tradeoff: always-on is simpler and honest. Hours-gating avoids collecting overnight requests nobody will read until morning, but adds schedule logic and a worse night experience.
Recommendation: always-on queue with the escalation notice for the MVP. The clinic phone number in the notice covers the night case.
Needs answer: what the business wants patients to hear at 2am.

**D5. Timeout values.**
Options: inactivity 30 minutes, escalation 15 minutes, or other values.
Tradeoff: shorter timeouts resume the AI sooner but can cut off slow patients. Longer timeouts hold chats open with nobody reading them.
Recommendation: 30 and 15, both env-configurable, tuned after the first week of real data.
Needs answer: confirm defaults.

**D6. Event history storage.**
Options: reuse `business.audit_events`, or a dedicated `engagement.handoff_events` table.
Tradeoff: audit reuse is zero new tables and already append-only with actor attribution, but its rows are generic and the inbox cannot render a rich timeline from them without interpretation. A dedicated table gives a clean domain timeline but is another table to maintain.
Recommendation: audit events for the MVP. The handoffs row itself carries the current state, which is all the inbox needs. Add the events table only if the product wants a visible per-conversation timeline.
Needs answer: confirm, or specify the timeline requirement now.

**D7. New message purpose values versus reusing `status`.**
Options: add `human_agent_reply` and `handoff_notice` to the CHECK, or reuse the unused `status` purpose with metadata in `provider_payload`.
Tradeoff: new values are cleaner for insights queries but require the constraint ALTER on the live database. Reuse requires no schema change but bakes ambiguity into every future query.
Recommendation: add the two values. The ALTER is small, online, and done once. The alternative pollutes the most-queried table in the system.
Needs answer: confirm the live-database ALTER is acceptable to whoever operates it.

**D8. Mid-run suppression behavior.**
Options: suppress the AI reply and record it as `skipped`, or let it send anyway.
Tradeoff: suppression guarantees the patient never sees an AI answer after "connecting you", but discards a possibly useful answer. Sending keeps the content but can confuse.
Recommendation: suppress. The connecting notice sets an expectation and the staff member sees the suppressed draft in the transcript and can reuse its content.
Needs answer: confirm.

**D9. Phase 2 intent tool.**
Options: ship the `request_human_agent` tool with the MVP, or defer.
Tradeoff: the tool catches paraphrases now but adds model-judgment risk and testing surface before the queue is proven.
Recommendation: defer. Ship the deterministic layer, measure misses from `ai_runs` metadata, add the tool with real data in hand.
Needs answer: confirm deferral.

---

## 16. Build order

Weekend-sized milestones, each leaving the system shippable.

1. **Foundation.** `60_handoff.sql`, config.toml entry, one-off deployment script, `handoff-intent.ts` with tests, the gate and trigger branch in `receptionist.service.ts` with tests. At the end of this weekend the AI pauses and the patient gets the connecting notice. Nobody sees the queue yet, so also close handoffs immediately with reason `no_agent` behind a flag, or simply keep the notice honest by saying the team will follow up. Decide during build.
2. **Queue and inbox.** `handoff.service.ts`, `handoff.routes.ts`, the inbox page, sidebar and routes, i18n strings. At the end of this weekend staff can claim, read, reply, and close.
3. **Jobs and guardrails.** `handoff.job.ts` for inactivity and escalation, agent rate limit, audit attribution, retention cleanup, `assertDatabaseReady` entry.
4. **Hardening.** Edge case tests from section 13, the Playwright inbox scenario, the release-gate run, and the live-database deployment script review.

---

## 17. What this plan could not verify

Stated plainly so nobody discovers them in production:

- The live database was not inspected. All schema knowledge comes from the SQL files in `backend/database/schemas/` and the database README. The exact name of the `engagement.messages` purpose CHECK constraint must be read from the live database before writing the one-off script.
- The deployment path for schema changes on the live database is inferred from `backend/database/README.md` and `ops/db/provision.sh`. If the team has an established change script process not visible in the repo, this plan should follow it instead.
- `ops/nginx` configuration was not audited. It does not matter for the MVP because there is no streaming endpoint, but it matters if SSE is ever added.
- Whether reminder or review-request jobs ever message a customer whose conversation is in human mode was not traced end to end. Section 8 scopes them out of the gate, and the assumption should be confirmed against real booking traffic.
- Staff phone numbers do not exist in the schema today. The WhatsApp notification fast follow in section 12 assumes they will be added to `business.people` or `professional_data` when that decision is made.
- Real message volume and staff count are unknown. The polling interval, timeout defaults, and queue design assume clinic scale (tens of conversations per day, a handful of staff). If volume is orders of magnitude higher, revisit D3 and the inbox polling rate.
