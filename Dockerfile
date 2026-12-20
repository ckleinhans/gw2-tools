# syntax=docker/dockerfile:1

# One image, three entrypoints: web (default CMD), worker, and the
# one-shot migrate/bootstrap service (compose overrides the command).
# Build context is the repo root; .dockerignore keeps reference material,
# secrets, and local build output out of the image entirely.
#
# Base images are pinned to exact patch tags (Dependabot's docker
# ecosystem proposes bumps; review them like any other update). Pin to
# a digest instead if bit-for-bit reproducibility ever matters more
# than easy patch bumps: `docker buildx imagetools inspect node:...`.

FROM node:24.24.0-alpine AS base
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
# Builds web (Next standalone), worker bundle, and db bootstrap bundle.
RUN pnpm build

FROM node:24.24.0-alpine AS runtime
# Commit the image was built from; surfaced by /api/health so the
# running build is identifiable without shell access. CI passes the
# main commit when publishing to GHCR; the local-build override
# passes GIT_SHA from the shell; "unknown" for ad-hoc builds.
ARG GIT_SHA=unknown
LABEL org.opencontainers.image.revision=$GIT_SHA
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV GW2_BUILD_ID=$GIT_SHA
# The migrate bundle reads its SQL from here (see packages/db/src/migrate.ts).
ENV MIGRATIONS_DIR=/app/migrate/migrations
WORKDIR /app
RUN addgroup -S app && adduser -S app -G app
# Next.js standalone tree (server entry: apps/web/server.js) plus static
# assets, which standalone output deliberately does not include.
COPY --from=build --chown=app:app /app/apps/web/.next/standalone ./
COPY --from=build --chown=app:app /app/apps/web/.next/static ./apps/web/.next/static
# Worker bundle; compose runs `node worker/index.mjs` for the worker service.
COPY --from=build --chown=app:app /app/apps/worker/dist ./worker
# Migrate/bootstrap bundle + migration SQL; compose runs
# `node migrate/bootstrap.mjs` as the one-shot migrate service.
COPY --from=build --chown=app:app /app/packages/db/dist ./migrate
COPY --from=build --chown=app:app /app/packages/db/migrations ./migrate/migrations
USER app
EXPOSE 3000
# Web liveness for Docker healthchecks / external monitors. The worker and
# migrate services override/disable this in compose (no HTTP server).
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null || exit 1
CMD ["node", "apps/web/server.js"]
