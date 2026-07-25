# Frontend production-readiness review

Reviewed 2026-07-18. Scope: the React/Vite frontend, its user-facing API boundaries, automated tests, production build, and VPS serving path.

This is a dated review of the pre-refactor frontend. Test results and completed fixes below remain historical facts. Any future authentication, catalog, availability, or booking work must follow `DATABASE_REFACTOR_PLAN.md`; legacy role and table names in the reviewed implementation are not the target database contract.

## Release status

The frontend now builds successfully and has a production Nginx image definition, but release approval should wait for three environment-dependent checks below: a Docker/CI image build, authenticated E2E against a disposable Supabase environment, and a manual visual smoke test in real browsers. Unit tests, type-checking, linting, and the production bundle can run without production credentials.

Self-service registration is intentionally out of scope. Accounts must be created by an administrator in Supabase Auth; the product exposes login and password recovery only.

The administration frontend intentionally excludes the public website chat UI. Backend website-messaging APIs and orchestration remain available for a future standalone widget owned by a client-facing website.

## Verification performed

| Check | Result |
| --- | --- |
| Workspace TypeScript/Vite build | Passed for backend and frontend. |
| Workspace lint | Passed. |
| Frontend Vitest | 8 files, 18 tests passed. |
| Backend Vitest | 19 files, 121 tests passed. |
| Playwright configuration discovery | 13 tests across setup, Chromium, Firefox, WebKit, and mobile-login projects discovered successfully. |
| Mobile login E2E | Passed at the Pixel 5 viewport, including no-registration and no-horizontal-overflow assertions. |
| Authenticated cross-browser E2E | Not run; test Supabase credentials were unavailable. |
| Frontend Docker image build | Not run locally because the Docker CLI is unavailable; CI now contains an image-build check. |
| Manual visual browser pass | Not run because the in-app browser was unavailable. |

## Findings addressed

| Priority | Finding | Resolution |
| --- | --- | --- |
| Critical | There was no production frontend server/image, SPA fallback, `/api` proxy, health endpoint, or frontend VPS procedure. | Added `frontend/Dockerfile`, an Nginx template, a build-time configuration gate, health check, caching/security headers, and deployment documentation. |
| High | “Forgot password?” was a button with no behavior. | Added the documented Supabase email-reset/update flow, a protected new-password screen, validation, neutral anti-enumeration feedback, and bilingual messages. No registration was added. |
| High | Missing/invalid Supabase settings could fail during module initialization or leave auth loading without actionable feedback. | Client construction is safe, configuration is validated, and the app renders explicit configuration/auth recovery states. |
| High | Unknown dashboard roles defaulted to `admin`; staff could also navigate directly to the catalog route. | The reviewed frontend was changed to fail closed and role-gate the legacy route. This records the historical fix only. Under the target database design, dashboard access is granted by a matching `business.people.auth_user_id`; there is no admin/staff/clinician catalog-access matrix. |
| High | Calendar, insights, and catalog fetch failures were sometimes presented as legitimate empty data. | Added first-load error states, stale-data refresh warnings, request timeouts, retry controls, and stale-response protection for polling. |
| Medium | The initial JavaScript bundle was 1.20 MB minified (352.86 KB gzip). | Route-level lazy loading split the app. The entry chunk is about 180.4 KB minified (57.3 KB gzip), while Supabase and charting load as separate chunks. |
| Medium | Today’s appointment form offered elapsed times and accepted several avoidable invalid values. | Past slots are filtered in clinic time; doctor/date/time checks, trimming, length limits, phone validation, and clearer errors were added. Server validation is still authoritative. |
| Medium | `color-scheme: light dark` allowed dark native controls inside an otherwise light-only UI. | The default is explicitly light, with dark controls enabled only when a `.dark` theme is actually active. Mobile viewport units and minimum layout width were also corrected. |
| Medium | Playwright reused one authenticated refresh token across Chromium, Firefox, and WebKit while a logout test revoked it. | Each browser now receives an isolated auth state, parallelism is controlled, and a mobile login/no-registration/overflow scenario was added. |
| Medium | Route loading used generic text that did not preserve layout or preview incoming content. | Added responsive login, dashboard, and content-shaped skeletons for session loading, lazy-route Suspense, and data loading. |

## Remaining issues and recommended follow-ups

1. **Release gate — frontend image has not been built in this environment.** Docker is unavailable locally. Let the new CI image-build step pass, or build the image on a Docker-capable host, before deploying it.
2. **Release gate — Supabase invite-only settings require external verification.** Disable **Allow new users to sign up** and **Allow anonymous sign-ins**, configure the exact reset redirect, and use production SMTP. The repository cannot enforce hosted Auth settings; [Supabase documents](https://supabase.com/docs/guides/auth/general-configuration) that disabling sign-up restricts sign-in to existing users.
3. **Release gate — authenticated E2E not locally executed.** `TEST_USER_EMAIL`, `TEST_USER_PASSWORD`, and Supabase test values were unavailable during this review. Run `pnpm test:e2e` against a disposable test project before release. Never use production data for E2E.
4. **Release gate — real-browser visual QA.** The in-app browser was unavailable during the review. Run the checklist below in current Chrome, Firefox, Safari, and at least one iOS/Android-sized viewport. The verified mobile E2E check does not replace visual review.
5. **High UX — booking form shows opening-hour candidates, not qualified-person live availability.** Conflicts are safely rejected by the backend, but users can still choose a slot that is unavailable. Add a service/person/date availability endpoint backed by approved services, `scheduling.person_services`, opening hours, closures, and confirmed booking ranges.
6. **Medium UX — consequential status actions lack confirmation.** Catalog content has only `draft` and `approved`; returning approved content to draft should have a confirmation dialog because it immediately hides the row from runtime AI. Cancel, complete, and no-show booking actions should also require confirmation where an accidental click has operational consequences.
7. **Medium delivery — frontend deployment automation is not configured.** The image and manual VPS runbook are ready, but a production hostname, SSH target, secret names, and rollback policy are needed before adding a frontend deployment workflow.
8. **Low maintainability — `CatalogView.tsx` is large.** Split dialogs and tab panels into feature-local modules as catalog functionality grows. Current route-level splitting already prevents it from affecting initial login load.

## Manual browser smoke test

- At 320 px, 375 px, tablet, and desktop widths: login fields and actions fit without horizontal page scrolling; Arabic switches direction without clipped controls.
- Confirm there is no sign-up, registration, or create-account action.
- Submit invalid login credentials and verify an inline error; request a reset link and complete the reset callback.
- Confirm a user whose Supabase Auth ID is linked through `business.people.auth_user_id` can access the dashboard and manage visible content. Confirm an unlinked Auth user cannot access dashboard data or routes.
- Visit every dashboard route, test empty/error/loading states, switch language, collapse/open mobile navigation, and log out.
- Create and reschedule an appointment; verify past times and Fridays are unavailable and API conflicts remain visible in the form.
- Reload `/dashboard/calendar` and `/reset-password` directly to verify Nginx SPA fallback.

## VPS release checklist

- Build with the production `VITE_SUPABASE_URL` and publishable/anon key; confirm no secret/service-role key is present in the frontend environment.
- Disable Supabase new-user and anonymous sign-ups, configure the site URL and exact `/reset-password` redirect URL, and verify custom SMTP reset delivery. Create dashboard users administratively, then link each authorized Auth UUID to exactly one `business.people.auth_user_id`. Do not use user-editable metadata or `app_metadata.role` as the target authorization source.
- Run backend and frontend on a private Docker network. Publish only frontend port `8080` to loopback and terminate TLS in the host reverse proxy.
- Verify `/healthz`, the proxied `/api` health route, security headers, direct SPA-route reloads, and hashed-asset caching.
- Run `pnpm build`, `pnpm lint`, `pnpm test`, and credentialed `pnpm test:e2e`; keep the previous container image available for rollback.
