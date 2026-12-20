# Build-Kontext ist das Repo-Wurzelverzeichnis:
#   docker build -f apps/worker/Dockerfile .
FROM node:22-alpine AS base
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/flex/package.json packages/flex/
COPY packages/analysis/package.json packages/analysis/
RUN pnpm install --frozen-lockfile
COPY packages packages
COPY apps/worker apps/worker
RUN pnpm --filter @vtj/worker build \
 && pnpm --filter @vtj/worker deploy --prod --legacy /out

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    MIGRATIONS_DIR=/app/drizzle
# pg_dump/pg_restore in der Version des Servers (PostgreSQL 17) für backup und
# restore-test; ca-certificates für sslmode=verify-full.
RUN apk add --no-cache postgresql17-client ca-certificates \
 && addgroup -S app && adduser -S app -G app
COPY --from=build --chown=app:app /out/node_modules ./node_modules
COPY --from=build --chown=app:app /out/package.json ./package.json
COPY --from=build --chown=app:app /repo/apps/worker/dist ./dist
COPY --from=build --chown=app:app /repo/packages/db/drizzle ./drizzle
USER app
# Befehl je Container Apps Job: migrate | run-once | backup | restore-test
ENTRYPOINT ["node", "dist/index.js"]
CMD ["run-once"]
