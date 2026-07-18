# AI Mind Frontend

The React administration dashboard is part of the root pnpm workspace. Run frontend commands from the repository root:

```bash
pnpm --filter @ai-mind/frontend dev
pnpm --filter @ai-mind/frontend test
pnpm --filter @ai-mind/frontend build
```

Route features live under `src/features`, dashboard composition lives under `src/app`, and reusable framework primitives live under `src/shared`.

The dashboard does not ship a public website chat page. The backend website-messaging core remains separate so a future client-facing site can provide its own embedded widget without placing it inside the administration application.

For local frontend development against a deployed backend, set `BACKEND_PROXY_TARGET=https://YOUR_API_HOST` in `frontend/.env` before starting Vite. This variable configures only the development proxy; browser requests remain same-origin under `/api`. Restart `pnpm dev` after changing it.

## Authentication

The dashboard intentionally has no registration flow. Administrators create staff accounts in Supabase Auth and assign authorization through `app_metadata`. The UI supports sign-in and password recovery only. In Supabase Auth General Configuration, disable both new-user sign-ups and anonymous sign-ins so direct Auth API calls cannot create accounts. Add the deployed `/reset-password` URL to the allowed redirect URLs and configure production SMTP for reset delivery.

## Production image

Build from the repository root so the workspace lockfile is available:

```bash
docker build -f frontend/Dockerfile \
  --build-arg VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co \
  --build-arg VITE_SUPABASE_ANON_KEY=YOUR_PUBLISHABLE_KEY \
  -t ai-mind-frontend .
```

The image listens on port `8080`, exposes `/healthz`, falls back to `index.html` for React Router paths, and proxies `/api` to `BACKEND_UPSTREAM` (default `http://ai-mind-backend:3000`). Place it behind the VPS HTTPS reverse proxy. Because Vite variables are build-time values, rebuild the image when either public Supabase value changes.
