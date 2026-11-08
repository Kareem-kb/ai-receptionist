# syntax=docker/dockerfile:1

# Stage 1: builder — installs deps and produces the static bundle
FROM node:22-alpine AS builder
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10.30.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY frontend/package.json ./frontend/package.json
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --filter @ai-receptionist/frontend

COPY frontend ./frontend

ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
RUN test -n "$VITE_SUPABASE_URL" && test -n "$VITE_SUPABASE_ANON_KEY"

RUN pnpm --filter @ai-receptionist/frontend build

# Stage 2: runner — nginx serves the static bundle and proxies /api
FROM nginx:1.27-alpine AS runner
ENV BACKEND_UPSTREAM=http://ai-receptionist-backend:3000

COPY frontend/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=builder /app/frontend/dist /usr/share/nginx/html

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -q -O - http://127.0.0.1:8080/healthz || exit 1
