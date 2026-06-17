# Use the official Node.js 20 image as the base
FROM node:20-alpine AS builder

# Set working directory
WORKDIR /app

# Enable Corepack for pnpm support
RUN corepack enable && corepack prepare pnpm@latest --activate

# Copy package.json and lockfile (if exists)
COPY package.json pnpm-lock.yaml* ./

# Install all dependencies (including devDependencies for the TypeScript build)
RUN pnpm install --frozen-lockfile || pnpm install

# Copy the rest of the application code
COPY . .

# Build the TypeScript code
RUN pnpm run build

# --- Production Image ---
FROM node:20-alpine AS runner

WORKDIR /app

# Enable Corepack for pnpm
RUN corepack enable && corepack prepare pnpm@latest --activate

# Copy package.json
COPY package.json pnpm-lock.yaml* ./

# Install ONLY production dependencies to keep the image small
RUN pnpm install --prod --frozen-lockfile || pnpm install --prod

# Copy the compiled Javascript from the builder stage
COPY --from=builder /app/dist ./dist

# Expose the application port
EXPOSE 3000

# Start the Node.js server
CMD ["pnpm", "run", "start"]
