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
COPY --chown=node:node backend/certs ./certs

USER node

EXPOSE 3000

CMD ["node", "dist/index.js"]
