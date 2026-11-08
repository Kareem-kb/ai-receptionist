# AI Receptionist Frontend

The React administration dashboard is part of the root pnpm workspace. Run frontend commands from the repository root:

```bash
pnpm --filter @ai-receptionist/frontend dev
pnpm --filter @ai-receptionist/frontend test
pnpm --filter @ai-receptionist/frontend build
```

Route features live under `src/features`, dashboard composition lives under `src/app`, and reusable framework primitives live under `src/shared`.

The dashboard does not ship a public website chat page. The backend website-messaging core remains separate so a future client-facing site can provide its own embedded widget without placing it inside the administration application.

For local frontend development against a deployed backend, set `BACKEND_PROXY_TARGET=https://YOUR_API_HOST` in `frontend/.env` before starting Vite. This variable configures only the development proxy; browser requests remain same-origin under `/api`. Restart `pnpm dev` after changing it.

## Authentication

The dashboard intentionally has no public registration flow. Access and roles come from the authenticated user's linked `business.people` record through `GET /api/dashboard/me`; the frontend does not trust editable user metadata for authorization. Existing administrators can create additional administrators from **Admin users**. The privileged `SUPABASE_SECRET_KEY` remains server-only. New users set their password through **Forgot password?**. Add the deployed `/reset-password` URL to Supabase Auth's allowed redirect URLs and configure production SMTP for password-reset delivery. Keep both new-user sign-ups and anonymous sign-ins disabled.

## Current catalog

`/dashboard/catalog` edits the current declarative database contract: business details, opening hours, closures, categories, fixed-price services, package components, percentage or fixed promotions, people and their working hours, clinical service rules, and knowledge documents. Approved records are authoritative for the AI. The dashboard deliberately does not offer legacy price ranges, starting prices, insurance rules, age eligibility, or doctor-specific pricing because those capabilities are not modeled by the current schema.

The provider-cost values in Insights are usage-based estimates. Billable cost adds the backend's configured billing markup; the frontend does not assume a fixed percentage.

## Production image

Build from the repository root so the workspace lockfile is available:

```bash
docker build -f frontend/Dockerfile \
  --build-arg VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co \
  --build-arg VITE_SUPABASE_ANON_KEY=YOUR_PUBLISHABLE_KEY \
  -t ai-receptionist-frontend .
```

The image listens on port `8080`, exposes `/healthz`, falls back to `index.html` for React Router paths, and proxies `/api` to `BACKEND_UPSTREAM` (default `http://ai-receptionist-backend:3000`). Place it behind the VPS HTTPS reverse proxy. Because Vite variables are build-time values, rebuild the image when either public Supabase value changes.
