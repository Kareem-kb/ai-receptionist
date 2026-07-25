# AI Mind: Multi-Vertical Research and Simplified Database Direction

**Audience:** Investors, stakeholders, product and engineering partners  
**Research date:** 11 July 2026  
**Scope:** Codebase audit plus current public product documentation, industry material, and community discussions  
**Status:** Market and product research. `DATABASE_REFACTOR_PLAN.md` supersedes this report wherever it defines the current database target.

## Executive summary

AI Mind is a working, early-stage **AI clinic front desk**, not yet a multi-tenant marketplace. Its current differentiator is a bilingual, conversational WhatsApp flow that can answer clinic questions from a retrieval-augmented knowledge base, find live doctor availability, book, reschedule and cancel appointments, send reminders, and provide a signed calendar file. A small authenticated dashboard shows clinic KPIs, recent appointments and doctor workload.

The expansion opportunity is credible because appointment-led service businesses share a useful operational spine: one business profile, people, services, qualifications, availability, customers, bookings, notifications, approved knowledge and reporting. Competitor products validate broader opportunities across beauty, wellness, fitness and clinics. The immediate database target is intentionally smaller: one database per business, one location, one performing person per booking, WhatsApp only, and no dormant multi-tenant, resource, capacity, or commerce structures.

### Key findings

1. **The closest expansion wedge is beauty and appointment-led wellness.** These verticals can reuse conversational booking, reminders, client history, forms and one-to-one scheduling. Their principal additions are variable duration, buffers/processing time, resources, deposits, point of sale, packages, client preferences and staff commissions.
2. **Fitness is a second scheduling model, not just another label.** It needs recurring class templates, capacity, rosters, waitlists, passes/memberships, attendance/check-in, instructor substitutions and room/equipment allocation.
3. **After the simplified core is stable, deposits/card-on-file, cancellation policies, waitlists and self-service are strong candidates for separate future modules.** They directly address empty slots, no-shows and staff administration, but they are not part of the current database refactor.
4. **The dashboard should reflect one configured business.** A deployment may use clinic or salon terminology and show only the functions it actually supports. The current database has no tenant, workspace, location-switching, entitlement, or granular permission tables. Those are later product decisions.
5. **Start as focused vertical SaaS; evaluate embedded payments and marketplace monetization later.** Vendor pricing shows viable subscriptions and transaction revenue, but payments and marketplace structures are not part of the current database target. A marketplace before local liquidity would add cost and trust risk without delivering demand.
6. **Production hardening is a prerequisite to external scale.** The code has good security intent and several safeguards, but release readiness is not established by the present test set. Explicit grants, RLS, linked-user authorization, audit logs, atomic job handling, retention cleanup and broader regression coverage remain necessary.

### Recommended investment thesis

Fund AI Mind as a **communications-first service operating system**: a reusable one-business scheduling kernel with WhatsApp/AI as the acquisition and automation layer. The near-term value is the ability to turn unstructured conversations into safe, approved-service bookings while keeping catalog facts, policies, qualifications and availability synchronized. Commerce, multi-location operation, additional channels and a marketplace remain later opportunities—not first-release database requirements.

## 1. Research method and confidence

The current-state assessment is based on direct inspection of the repository and local build/test execution. Market findings prioritize official vendor/support documentation and primary technical documentation. Community posts are used only to expose workflow pain points and are treated as directional rather than representative market statistics.

| Evidence class | Use in this report | Confidence |
|---|---|---:|
| Repository code, SQL migrations and local test/build results | Current capabilities and gaps | High |
| Official product and support documentation | Available features and business-model patterns | High for feature existence; medium for vendor outcome claims |
| PostgreSQL, Supabase, AWS, Stripe and Google documentation | Architecture recommendations | High |
| Reddit/practitioner discussions | Unmet needs, friction and sentiment | Low–medium; anecdotal |
| Vendor-reported usage or performance numbers | Directional validation only | Low–medium; not independently verified |

No independent customer interviews, production telemetry, local regulatory analysis or market-sizing study were available. Statements about product demand should be validated through design-partner interviews and instrumented pilots before major investment.

## 2. Project overview and current state

### 2.1 What the product currently does

The project is an AI-powered clinic coordinator delivered primarily through the official Meta WhatsApp Cloud API. A patient can:

- ask questions about clinic services, prices, offers, policies, opening hours and location;
- search live availability by doctor, department, date and time of day;
- book a specific doctor and time after explicit confirmation;
- retrieve their active bookings and cancel or reschedule an owned appointment;
- receive a signed, expiring `.ics` calendar link and a WhatsApp reminder;
- converse in English or Arabic, including Arabic date/time expressions.

Staff can authenticate through Supabase Auth and view a read-only dashboard with appointments today, conversion rate, unique patients, recent appointments and doctor appointment counts.

### 2.2 Technical stack and infrastructure

| Layer | Current implementation |
|---|---|
| Backend | Node.js, Express 5, strict TypeScript, Zod, Axios |
| Frontend | React 19, Vite 8, Tailwind CSS 4, shadcn/Base UI, Recharts, React Router |
| AI orchestration | LangGraph/LangChain tool-calling with one OpenAI `gpt-5.4-mini` model for orchestration and patient responses |
| Data | Supabase PostgreSQL, `pgvector`, `pg`, LangGraph PostgreSQL checkpoints |
| Identity | Supabase Auth; server checks `app_metadata.role` for `admin` or `staff` |
| Channels | Meta WhatsApp Cloud API; downloadable iCalendar event |
| Background work | In-process `node-cron` reminders; PostgreSQL webhook deduplication |
| Delivery quality | Vitest unit/component tests, Playwright configuration, GitHub Actions, Dockerfile |

Repository evidence: [README.md](../README.md), [PROJECT_GUIDELINES.md](PROJECT_GUIDELINES.md), [backend/src/index.ts](../backend/src/index.ts), [backend receptionist graph](../backend/src/features/receptionist/agent/graph.ts), [frontend dashboard layout](../frontend/src/features/dashboard/DashboardLayout.tsx).

### 2.3 What is demonstrably implemented versus planned

| Area | Implemented in code | Important limitation |
|---|---|---|
| Conversational AI | Tool-calling graph, persistent conversation checkpoints, separate response formatter | Model and prompts are clinic-specific; operational safety still relies heavily on prompt behavior |
| Knowledge Q&A | `pgvector` retrieval over clinic Markdown documents | Retrieval is not yet governed by the target approved-only document view or structured-data precedence |
| Availability | Generates future slots and filters doctor schedules | Fixed 30-minute cadence, hard-coded Jeddah timezone/hours, Friday closure and lunch rule |
| Booking lifecycle | Book, list, cancel and reschedule with patient phone ownership checks | Doctor-centric schema; no reusable service catalog, person-service qualification, combined service lines, or variable-duration overlap guard |
| Collision prevention | Unique confirmed appointment for doctor/start time | Prevents identical starts only; variable-duration overlaps need range exclusion |
| Communications | Verified webhook signature, deduplication states, WhatsApp reply and reminder | Reminder worker is in-process and still needs the target durable notification-job and retry behavior |
| Calendar | Signed, expiring ICS links | One-way file only; no Google/Microsoft two-way sync |
| Dashboard | Supabase login, three KPIs, recent table, workload chart | Read-only with legacy clinic names and no operational write workflows; the target intentionally remains one business and one location |
| Authorization | Authenticated staff/admin middleware and RLS enabled on core tables | Legacy authorization depends on metadata roles; the target uses `business.people.auth_user_id = auth.uid()` plus explicit grants and RLS |
| Testing | 8 backend tests and 1 frontend test passed locally; both production builds passed on 11 July 2026 | Test breadth is far below the hardening checklist; E2E was not executed because it requires configured external credentials/services |

The local frontend build emitted a large-bundle warning (about 842 kB minified JavaScript before gzip), which is not a blocker for the MVP but supports route-level code splitting as modules are added.

### 2.4 Current strengths

- **A complete conversational loop:** the product can move from question to real database action, rather than only answering FAQs.
- **Channel-market fit:** messaging handles customers who would otherwise call or text staff. Fresha now markets a similar AI concierge for calls/messages, booking and FAQs, which validates the category while also showing that AI reception is becoming competitive rather than unique ([Fresha AI Concierge](https://www.fresha.com/for-business/features/ai-concierge)).
- **Useful safety foundations:** verified webhook signatures, server-derived phone identity, ownership-scoped update queries, signed calendar links, role checks and fail-closed startup are present.
- **Reusable Postgres foundation:** relational scheduling, vector search and durable conversation state can remain in one operational platform during the next stage.
- **Bilingual/localized interaction:** English/Arabic date interpretation, Jeddah-time reasoning, and a prompt-configured natural Saudi Hijazi response style are valuable regional capabilities. The same layer can be configured for another business's preferred language, dialect, formality, vocabulary, and brand personality; spoken accent customization would require a voice channel and supported voice model.

### 2.5 Readiness and principal risks

The product should be described to investors as **validated engineering MVP / pre-production platform**, not production-ready multi-tenant SaaS. The repository guidelines themselves identify production hardening as the next phase. Key risks are:

- no reusable structured service catalog, person-service qualification, or variable-duration booking model;
- business/location configuration and dashboard identities are not yet normalized into the target `business` schema;
- no payment, refund, payout, tax or marketplace seller onboarding;
- no dashboard write workflows or operational calendar;
- limited security and failure regression coverage;
- in-process reminders and incomplete durable delivery orchestration;
- fixed schedules and healthcare terminology embedded in SQL, tools, prompts and UI;
- no privacy/compliance certification; medical records, prescriptions and insurance are not present.

## 3. Market and community insights

### 3.1 Features that have generalized across verticals

Official competitor documentation consistently converges on the following platform capabilities:

| Capability | Evidence and interpretation |
|---|---|
| 24/7 self-booking and live availability | Core to Fresha, Square, Mindbody, Jane, Pabau and Vagaro. It is table stakes, not a differentiator. |
| Variable services, staff and resources | Fresha ties bookability to an available location, qualified staff member and required resource; Square exposes room/chair/station resource management ([Fresha service availability](https://www.fresha.com/help-center/knowledge-base/catalog/101829-manage-service-availability), [Square pricing/features](https://squareup.com/us/en/appointments/pricing)). |
| Deposits, cards and no-show rules | Fresha, Square, Jane and Pabau all expose deposits/card confirmation or no-show policies. This is one of the clearest cross-vertical revenue-protection patterns ([Fresha payments](https://www.fresha.com/for-business/features/payments), [Pabau features](https://pabau.com/features/)). |
| Waitlists | Square explicitly positions waitlists as a way to fill cancellation/reschedule gaps; Mindbody, Fresha and Pabau provide similar functionality ([Square waitlist](https://squareup.com/help/us/en/article/7923-waitlist-with-square-appointments), [Mindbody scheduling](https://www.mindbodyonline.com/business/scheduling)). |
| Recurring appointments/classes | Required for repeat treatments, therapy, personal training and group fitness; present in Mindbody, Square and Vagaro documentation. |
| Forms, notes and client history | Beauty vendors store preferences, allergies, patch tests and treatment notes; clinic products add intake, charting, insurance and billing ([Fresha features](https://www.fresha.com/for-business/features), [Jane features](https://jane.app/us/features)). |
| Memberships, packages and loyalty | Vagaro combines services/classes, automated billing, packages and rewards; Fresha and Mindbody do the same. These create predictable revenue and repeat use ([Vagaro memberships](https://www.vagaro.com/pro/memberships)). |
| Integrated payments/POS | Scheduling and checkout are joined in Fresha, Square, Vagaro, Mindbody and Pabau; the booking is an economic transaction, not only a calendar event. |
| Multi-location and permissions | Fresha uses workspaces, locations, role permissions and one-account workspace switching; Square provides location-specific profiles and reporting ([Fresha workspace settings](https://www.fresha.com/help-center/knowledge-base/workspace-settings), [Square locations](https://squareup.com/help/us/en/article/5580-manage-multiple-locations-with-square)). |
| Marketplace discovery and verified reviews | Fresha and Vagaro combine business software with a consumer marketplace, rich listings and verified post-visit reviews ([Vagaro Marketplace](https://www.vagaro.com/pro/marketplace), [Fresha Marketplace](https://www.fresha.com/for-business/features/marketplace)). |

### 3.2 Problems platforms solve well

Successful platforms reduce five expensive forms of operational friction:

1. **Back-and-forth communication:** online or conversational booking converts an inquiry while intent is fresh.
2. **Unused capacity:** reminders, confirmations, deposits and waitlists reduce no-shows and refill cancellations.
3. **Constraint coordination:** the system matches customer, service, qualified provider, room/equipment and time.
4. **Fragmented administration:** one client record connects forms, history, communication, payment and rebooking.
5. **Revenue leakage:** checkout, memberships, packages, add-ons, inventory and commissions connect schedule utilization to revenue.

Vendor claims about percentage reductions in cancellations or revenue uplift were not independently verified and should not be used in an investment model without cohort data.

### 3.3 Community-requested features and pain points

Practitioner discussions add detail that polished vendor pages understate:

- Multi-staff salon owners ask for **walk-in handling, multi-client/multi-service bookings and better “any staff” assignment** ([r/smallbusiness salon booking discussion](https://www.reddit.com/r/smallbusiness/comments/1c6f8kg)).
- Salon users report friction when booking several services and resistance to forced account creation; others emphasize that reliability, deposit math and client record edits matter more than a polished demo ([r/smallbusiness software advice](https://www.reddit.com/r/smallbusiness/comments/1so93tp/salon_booking_software_advice/)).
- Massage/wellness practitioners repeatedly ask for a small coherent bundle—online booking, text reminders, intake forms, SOAP-style notes and gift certificates—without a difficult interface ([r/MassageTherapists](https://www.reddit.com/r/MassageTherapists/comments/1fw7tka)).
- Clinic practitioners value integrated scheduling, forms and reminders but report that insurance-heavy billing can determine whether a general practice platform is sufficient ([r/Chiropractic](https://www.reddit.com/r/Chiropractic/comments/16hnxsz)).
- Pricing threads show sensitivity to **variable commissions, payout timing, add-on fees and vendor lock-in**. This is directional evidence, not a quantified willingness-to-pay study.

Product implication: workflow completeness, reliability, migration/export, transparent pricing and support are acquisition features. A broad feature list with brittle edge cases will not retain operationally dependent businesses.

## 4. Multi-vertical product requirements

### 4.1 Current reusable database kernel

The current target keeps only the reusable structures required for the first appointment-led release:

- one combined business/location profile with timezone, currency, contact details and booking configuration;
- people, optional Supabase Auth links, bookability, spoken languages and flexible professional data;
- English categories and services with multilingual matching keywords, one current price, duration and buffers;
- approved promotions attached directly to services;
- opening hours, closures and explicit person-service qualifications;
- confirmed bookings with one performing person and one or several sequential service lines;
- customers, WhatsApp conversations, messages, webhook events and notification jobs;
- ordered multi-service request sets, request items and consolidated AI-run logs;
- approved English documents, chunks and embeddings for long-form RAG;
- a generic audit trail;
- one optional clinical rules table and one optional service-components table.

There are deliberately no organization, tenant, location, membership, granular permission, generic channel, room, equipment, capacity, hold, waitlist, payment, membership, inventory or marketplace tables in this release. Those remain future modules that require evidence and explicit migrations.

### 4.2 Vertical comparison

The following table is long-term market research. It must not be interpreted as the current database inventory; only the clinic/salon-compatible appointment core described above is in the refactor plan.

| Vertical | Shared capabilities used | Unique or strongly customized needs | Industry-tailored dashboard experience |
|---|---|---|---|
| Clinics / allied health | Appointments, providers, rooms, reminders, payments, forms, client portal | Patient vs client terminology; intake/consent; charting/treatment plans; clinical permissions; telehealth; referral/insurance/prescription/EHR integrations where legally applicable; longer retention and audit requirements | Patient queue, provider calendar, intake status, clinical tasks and clinic KPIs; sensitive fields hidden by role |
| Salons and beauty | Staff calendar, client CRM, payments, waitlist, forms, marketplace | Multi-service/multi-staff journey; processing and finishing time; add-ons; “any professional”; walk-ins; patch tests; formulas/preferences/photos; tips; retail inventory; commissions/booth renters | Staff-column calendar, processing-time visualization, walk-in queue, checkout/POS, rebooking and retail widgets |
| Spa and appointment-led wellness | Most beauty kernel plus forms and packages | Rooms/equipment; couples/group bookings; contraindications, waivers and SOAP/treatment notes; recurring care plans; gift cards; memberships; therapist gender/preference filters | Room/provider views, form readiness, package balance, care-plan and utilization KPIs |
| Fitness / classes | Locations, instructors, resources, payments, communications | Recurring class series; capacity and roster; waitlist promotion; passes/credits/memberships; check-in; attendance/no-show penalties; spots/seats; instructor substitution; livestream links; family/member accounts | Timetable and roster first, capacity indicators, check-in mode, membership and attendance dashboards |
| Personal training / coaching | One-to-one booking plus fitness commerce | Session packs, program plans, goals/progress, recurring sessions, shared equipment, hybrid virtual/in-person | Coach calendar, client progress, remaining credits and renewal alerts |
| Mobile/home services | Services, staff, payments, communications | Service address; travel zones; route/travel buffers; dispatch; estimates/quotes; job status; before/after evidence; variable completion time | Map/dispatch board, route-aware calendar, quote-to-job funnel |
| Resource/rental services | Customers, payments, policies | Quantity/capacity inventory, deposits, pickup/return windows, damage/late fees, maintenance blocks | Resource timeline, availability grid and return exceptions |
| Professional services | Appointments, forms, invoices, reminders | Lead qualification, round-robin assignment, document exchange, project/case link, billable time, video meeting integrations | Pipeline plus consultation calendar; less emphasis on POS/inventory |

### 4.3 Future clusters and expansion logic

- **Appointment-led cluster:** clinic, salon, massage, therapy and personal training. The current shared engine is person + service + time; required rooms or equipment are a future extension.
- **Class-led cluster:** yoga, Pilates, dance, group training. Shared engine: recurring event + instructor + room + capacity + roster.
- **Job/dispatch cluster:** home beauty, repair, cleaning and other mobile services. Shared engine: assignee + service area + travel + job state.
- **Asset-led cluster:** room, court, equipment and rental booking. Shared engine: resource quantity + time range + operational turnaround.

The product should launch one simplified appointment-led model first. The other clusters are research directions, not requirements to encode as dormant first-release tables.

## 5. Recommended current architecture

### 5.1 Dashboard and business context

The first-release dashboard operates inside one business and one location. It needs no workspace selector, location selector, entitlement registry, membership table, or granular role matrix.

- `business.profile` stores the singleton business and location configuration.
- `business.people.auth_user_id` links an authorized person to Supabase Auth.
- A non-null valid link grants dashboard access; a null link means no dashboard access.
- Any linked dashboard user may manage dashboard-visible content.
- `person_type` describes the person; it does not grant access.
- `is_bookable` controls whether the person may receive bookings; it does not grant dashboard access.
- Clinic terminology may be shown in the clinic deployment, while the database keeps reusable people, service and booking entities.

### 5.2 Domain schemas

Keep related tables in clear server-only domains:

```text
business     profile, people, audit_events
catalog      categories, services, promotions, promotion_services
scheduling   opening_hours, closures, person_services, bookings, booking_services
automation   service_request_sets, service_requests, ai_runs
engagement   customers, verification_challenges, conversations, messages,
             webhook_events, notification_jobs
knowledge    documents, document_chunks
clinical     service_rules (optional clinic module)
```

`catalog.service_components` is optional when a business sells packages. Supabase-owned schemas remain untouched. The `public` schema should contain only deliberate API views/functions and temporarily retained vendor tables.

### 5.3 Core relationships and historical facts

```text
business.profile
business.people -> auth.users (optional dashboard link)
catalog.categories -> catalog.services
business.people <-> catalog.services through scheduling.person_services
engagement.customers -> engagement.conversations -> engagement.messages
scheduling.bookings -> scheduling.booking_services -> catalog.services
knowledge.documents -> knowledge.document_chunks
automation.service_request_sets -> automation.service_requests
```

One booking reserves one performing person. It may contain several sequential service lines only when that person is qualified for every selected service and the complete visit is available. `scheduling.booking_services.quoted_price` preserves the confirmed price; service intervals and buffers preserve the scheduled visit. The first release does not add tax or service-name snapshots.

### 5.4 Scheduling engine

Availability uses:

- the approved service's duration and before/after buffers;
- the singleton business timezone and booking horizon;
- opening-hour intervals and dated closures;
- active bookability plus explicit `scheduling.person_services` qualification;
- the requested person's existing confirmed reservation ranges;
- one atomic confirmation transaction.

A booking row is created only after customer confirmation. PostgreSQL range types and a GiST exclusion constraint prevent overlapping confirmed reservation ranges for the same person. Different people may be booked at the same time. Rooms, equipment, capacity, booking holds, recurring classes, waitlists, deposits and person-specific prices are deferred.

### 5.5 Database isolation and authorization

Each business receives a separate database, so operational tables do not carry `organization_id`, `business_id`, or `location_id`. Security still requires:

- domain schemas kept server-only;
- explicit revocation from `PUBLIC`, `anon`, and `authenticated`;
- deliberate grants only for approved views or functions;
- RLS as defense in depth;
- authorization through `(select auth.uid()) = business.people.auth_user_id`;
- indexed columns used by authorization and foreign-key checks;
- least-privilege application credentials and an unexposed service-role key;
- audit events and explicit retention cleanup.

Multi-business or multi-location operation is a future architectural decision, not dormant first-release schema.

### 5.6 AI, catalog and messaging architecture

Retain AI as the natural-language interface while keeping facts and writes deterministic:

- fetch every approved service through `catalog.service_discovery_v`;
- validate `total_approved`, remove it, and send the AI only `service_id`, `title`, `category_name`, and `keywords`;
- translate non-English customer text into English for matching and approved facts back into the customer's language;
- keep one ordered `automation.service_requests` row per mentioned service;
- retrieve full details in one call only for selected service UUIDs;
- obtain price, promotion, qualification and availability from structured rows;
- retrieve only `knowledge.approved_chunks_v` for approved long-form content;
- filter service-specific RAG by resolved service UUID and never use RAG to enumerate the catalog;
- require explicit confirmation and server validation for every write;
- support one WhatsApp business account, with provider IDs, retries and final delivery status stored in engagement tables;
- retain raw WhatsApp messages for four calendar months and completed automation records for one year.

Additional channels and two-way calendar integrations remain future work and require explicit migrations rather than unused generic tables.

## 6. Feature priorities

### 6.1 Priority framework

Scores below combine observed cross-vertical demand, adjacency to current code and platform leverage. They are strategic estimates, not statistically derived customer scores.

| Priority | Capability | Demand | Feasibility from current base | Why now |
|---:|---|---:|---:|---|
| P0 | Apply and verify the authoritative database refactor | Very high | Medium | Establishes the small reusable foundation before application expansion |
| P0 | Structured approved catalog and complete compact discovery | Very high | High | Ensures the AI sees every service without loading every full description |
| P0 | Person-service qualification and confirmed-only multi-service booking | Very high | Medium | Supports clinic and salon scheduling while preventing same-person overlap |
| P0 | Approved-only RAG with structured-data precedence | Very high | Medium | Prevents draft or unverified content from reaching customers |
| P0 | Explicit grants, RLS, linked-user authorization and audit events | Very high | Medium | Protects internal schemas and removes legacy metadata-role ambiguity |
| P0 | Durable messaging and confirmed retention cleanup | High | Medium | Preserves delivery reliability and limits raw WhatsApp/AI-log retention |
| P1 | Application cutover and operational dashboard alignment | Very high | Medium | Makes the backend and dashboard consume the new database contract correctly |
| Future | Forms, payments, deposits, waitlists and calendar sync | High | Medium–low | Valuable only after the core is stable and each database decision is approved |
| Future | Memberships, packages beyond service composition, inventory and loyalty | Medium–high | Low–medium | Adds commercial complexity not needed by the first release |
| Future | Rooms, equipment, capacity and fitness classes | Segment-specific | Low–medium | Requires a different resource/event model |
| Future | Multi-location, multiple channels and multi-business account switching | Segment-specific | Low | Requires explicit identity, location and channel migrations |
| Future | Marketplace, EMR replacement, dispatch and rental workflows | Segment-specific | Low | Pursue only with evidence, compliance review and committed design partners |

### 6.2 Recommended sequencing

**Phase 0 — Trustworthy clinic foundation (0–3 months)**

Reconcile migration history, apply the domain schemas and simplified table model, migrate existing data, add the compact catalog and approved-RAG views, add the person-range exclusion constraint, apply explicit grants/RLS, and verify retention and acceptance tests.

**Phase 1 — Reusable appointment platform and beauty/wellness pilot (3–6 months)**

Cut the backend and dashboard over from doctors/departments/appointments to people/categories/services/bookings. Implement complete compact discovery, batch detail loading, approved-only RAG, linked-user dashboard access, multi-service request tracking, and combined visits when one person can perform every service.

**Phase 2 — Measure and decide the next module (after a stable cutover)**

Use real clinic and salon workflows to decide whether the next need is forms, payments, waitlists, resources, or another feature. Write a focused database plan before adding its tables.

**Phase 3 — Broader resource or commerce modules**

Only after approval, add the smallest normalized extension for the selected requirement. Do not pre-create unused location, resource, channel, membership, or entitlement tables.

**Phase 4 — Multi-location, multi-channel, fitness, or marketplace work**

Only after supply, availability accuracy and repeat booking are proven: rich listings, geo/service search, verified reviews, seller onboarding, marketplace payments, disputes, ranking governance and acquisition attribution.

Gate each phase on measurable behavior, not feature completion alone.

## 7. Business model recommendations

### 7.1 Recommended model: SaaS first, marketplace second

Use a hybrid revenue model in stages:

1. **Subscription per business database** for the current single-location product. Per-location pricing applies only after multi-location support exists.
2. **Module tiers:** Core Booking; Growth (payments, waitlist, campaigns, memberships); vertical modules; enterprise controls.
3. **Embedded-payment revenue** and optional instant payout/financial-service revenue where regulation and processor terms permit.
4. **Usage-priced communications/AI** above an included allowance, shown transparently.
5. **Implementation, migration, white-label and API plans** for larger partners; multi-location plans remain future work.
6. **Marketplace acquisition fee** only for demonstrably new customers supplied by the marketplace, never for direct or returning customers.

Mindbody uses a per-location subscription with higher tiers/add-ons and transaction fees; Square combines per-location plans with payment processing; Fresha charges a one-time acquisition commission for new marketplace customers; Vagaro emphasizes subscriptions and a no-booking-fee marketplace. These validate several models but also show that the fee structure is part of positioning ([Mindbody pricing](https://www.mindbodyonline.com/business/pricing), [Square pricing](https://squareup.com/us/en/appointments/pricing), [Fresha pricing](https://www.fresha.com/pricing), [Vagaro pricing](https://www.vagaro.com/pro/pricing)).

For payment architecture, decide whether AI Mind is a SaaS platform or merchant-of-record marketplace before implementation. Stripe distinguishes direct SaaS payments, where connected businesses can remain merchant of record, from marketplace flows where the platform controls funds and takes greater fee/loss responsibility ([Stripe SaaS vs marketplace](https://docs.stripe.com/connect/saas-platforms-and-marketplaces)). The lower-risk starting point is connected-business SaaS payments with platform fees; marketplace fund flow should follow legal, tax and dispute analysis.

### 7.2 Metrics investors and operators should see

**North-star:** completed service value processed through active businesses, paired with 90-day business retention.

Track:

- activated businesses and time to first live booking;
- weekly active staff and operational calendar usage;
- inquiry-to-availability, availability-to-booking and booking-to-completion conversion;
- performing-person utilization and fill rate;
- cancellation, late cancellation and no-show rate;
- waitlist fill rate, payment performance and marketplace acquisition only after those future modules exist;
- AI containment, human handoff, booking correction and tool failure rates;
- gross revenue retention, net revenue retention, CAC payback and support cost per business;
- adoption of implemented modules without counting deferred features.

### 7.3 Partnership potential

Highest-value partnership targets are WhatsApp solution providers, clinic/EHR systems and, after the relevant modules exist, payment processors, calendars, accounting vendors and multi-location operators. Provide stable server APIs, webhooks, isolated test databases and data export; partners should not build on prompt-coupled internal tools.

## 8. Product decisions and risks to validate

| Decision/risk | Recommended validation | Confidence today |
|---|---|---:|
| Owners value separate functional agents in one business workspace | Interview 15 operators and prototype Booking, Sales, Support and Insights navigation | Medium–high |
| Beauty/wellness is the best next wedge | Run 3–5 paid or commitment-backed design partnerships | Medium–high |
| WhatsApp materially improves conversion | A/B or cohort compare WhatsApp inquiry-to-booking with link/form booking | Medium |
| Deposits and waitlists improve economics | Measure no-show reduction and recovered slots by policy cohort | High on demand; unknown local effect size |
| Businesses accept usage-based AI/message fees | Price interviews and live packaging test | Low–medium |
| Marketplace fee is acceptable | Test only after marketplace generates attributable first visits; show fee before activation | Low |
| One isolated database per business meets operational and compliance needs | Threat model and jurisdiction-specific legal/security assessment | High for current simplicity; legal validation still required |
| Clinics want full EMR rather than integration | Segment by specialty, geography and insurance complexity | Low |

## 9. Actionable next steps

1. Adopt the canonical current terms: profile, person, category, service, qualification, customer, conversation, booking, booking service, approved document and audit event.
2. Recruit a design council: current clinic plus two salons, one appointment-led wellness business and one fitness studio. Capture their real catalogs, schedules, cancellation policies and failure cases.
3. Treat `DATABASE_REFACTOR_PLAN.md` as the current database contract and record any future deviation as a new decision.
4. Implement the isolated one-business database, structured catalog, qualification, confirmed booking, approved RAG and retention model before adding new modules.
5. Align the operational calendar and customer views with the new people and booking tables.
6. Add event instrumentation and baseline current conversion, no-show, correction and support metrics.
7. Pilot the reusable core with variable duration/buffers and multi-service booking; evaluate deposits, waitlists and resources separately.
8. Make migration/import and full export part of the product. Community evidence indicates switching cost and lock-in materially affect trust.
9. Conduct a jurisdiction-specific privacy, payments and healthcare review before storing clinical notes or operating marketplace payouts.
10. Set a marketplace go/no-go gate: minimum active supply density, availability accuracy, repeat rate and acceptable customer-acquisition economics in one geography.

## Conclusion

AI Mind has a useful working nucleus: conversational discovery and booking connected to real availability and a lightweight staff dashboard. The opportunity is to turn that nucleus into a common service-business operating layer, beginning with appointment-led beauty and wellness and adding fitness after class/capacity primitives exist.

The decisive work is architectural and operational, not cosmetic. A small one-business kernel, complete structured discovery, approved knowledge, person-qualified scheduling, customer records, a compatible dashboard and reliable event delivery must precede broader modules. Keeping future complexity out of the first schema reduces migrations now without preventing deliberate expansion later.

The recommended commercial path is equally staged: prove retention and workflow value with transparent per-business SaaS, then consider payments, retention modules, additional locations or a marketplace only when demand is demonstrated. That sequencing gives investors clear technical and commercial milestones while limiting regulatory, liquidity and trust risk.

## Source notes

All external pages were accessed on 11 July 2026. Vendor feature and outcome claims are attributed to the vendor and were not independently audited. Community posts are anecdotal and should guide discovery questions, not substitute for market research. Current-state claims are grounded in the repository at this date; later code changes may supersede them.
