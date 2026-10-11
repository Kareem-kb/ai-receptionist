FROM node:22-alpine AS builder

WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10.30.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY backend/package.json ./backend/package.json

RUN pnpm install --frozen-lockfile --filter @ai-mind/backend

COPY backend ./backend

RUN pnpm --filter @ai-mind/backend build

FROM node:22-alpine AS runner

WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10.30.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY backend/package.json ./backend/package.json

RUN pnpm install --prod --frozen-lockfile --filter @ai-mind/backend

WORKDIR /app/backend

COPY --chown=node:node --from=builder /app/backend/dist ./dist

USER node

EXPOSE 3000

# The root path returns 200 {"status":"ok"} once the HTTP server is listening;
# startup (schema readiness check + DDL) is covered by the start period.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:3000/ || exit 1

CMD ["node", "dist/index.js"]
