# AI Mind Frontend

The React dashboard and public chat widget are part of the root pnpm workspace. Run frontend commands from the repository root:

```bash
pnpm --filter @ai-mind/frontend dev
pnpm --filter @ai-mind/frontend test
pnpm --filter @ai-mind/frontend build
```

Route features live under `src/features`, dashboard composition lives under `src/app`, and reusable framework primitives live under `src/shared`.
