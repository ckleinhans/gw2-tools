# syntax=docker/dockerfile:1

# One image, two entrypoints: web (default CMD) and worker (compose overrides
# the command). Build context is the repo root; .dockerignore keeps reference material,
# secrets, and local build output out of the image entirely.

FROM node:24-alpine AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable && corepack prepare pnpm@12.30.1 --activate
WORKDIR /app

# Dependencies only, cached unless manifests or the lockfile change.
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/gw2-api/package.json packages/gw2-api/package.json
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile

FROM base AS build
# Installed workspace (node_modules at root and per package), then source
# overlaid on top; COPY merges, so node_modules survive the overlay.
COPY --from=deps /app ./
COPY tsconfig.base.json ./
COPY apps ./apps
COPY packages ./packages
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm build

FROM node:24-alpine AS runtime
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
WORKDIR /app
RUN addgroup -S app && adduser -S app -G app
# Next.js standalone tree (server entry: apps/web/server.js) plus static
# assets, which standalone output deliberately does not include.
COPY --from=build --chown=app:app /app/apps/web/.next/standalone ./
COPY --from=build --chown=app:app /app/apps/web/.next/static ./apps/web/.next/static
# Worker bundle; compose runs `node worker/index.mjs` for the worker service.
COPY --from=build --chown=app:app /app/apps/worker/dist ./worker
USER app
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
