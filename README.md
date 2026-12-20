# GW2 Tools

Unofficial Guild Wars 2 crafting and trading-post profit tools — Inspired by gw2profits.com. It is a standalone,
self-hostable Docker application.

## Layout

pnpm monorepo (Node 24):

- `apps/web` — Next.js (App Router) + Tailwind CSS. Serves the tools; reads
  precomputed results, never computes per request.
- `apps/worker` — Node worker: ingests items/recipes/prices from the official
  GW2 API and materializes calculation results into Postgres.
- `packages/core` — pure calculation logic (craft solver, salvage/forge/
  exchange expected value). No database, no network; unit-tested.
- `packages/db` — Drizzle schema, migrations, and query layer (Postgres).
- `packages/gw2-api` — typed GW2 API client with rate limiting and response
  validation.


## Running locally

Full stack (web + worker + Postgres) with Docker Compose:

    cp .env.example .env   # then set a real POSTGRES_PASSWORD in .env
    docker compose up --build

Web on http://localhost:3000; Postgres on 127.0.0.1:5432 (localhost only,
for dev tooling). `docker compose down` stops the stack; add `-v` to also
delete the database volume. Web and worker share one image built from the
root `Dockerfile` (worker overrides the command); the image contains no
secrets — configuration arrives via `.env`, which is
gitignored.

Web app only, without Docker (renders empty states until a database with
ingested data is configured via `DATABASE_URL`/`DATABASE_URL_READONLY`):

    pnpm install
    pnpm dev          # web app on http://localhost:3000

Checks (also run in CI):

    pnpm typecheck
    pnpm lint
    pnpm format:check
    pnpm test
    pnpm build

## Database

Schema design: [README.md](README.md). With the compose database
running, apply migrations and seed from the host:

    DATABASE_URL=postgresql://gw2:<password>@127.0.0.1:5432/gw2 \
      pnpm --filter @gw2-tools/db migrate
    DATABASE_URL=postgresql://gw2:<password>@127.0.0.1:5432/gw2 \
      pnpm --filter @gw2-tools/db seed

Seed is idempotent. Least-privilege roles for deployed environments:
`packages/db/sql/roles.sql` (web read-only, worker writer); the
production stack applies migrations + seed + roles automatically via
its one-shot `migrate` service.

## Ingestion worker

Jobs, schedules, bootstrap order, and the wiki (GFDL) ingestion safety
model: [README.md](README.md). Compute/materialization
(solver costs, EV and front-page rankings, freshness/provisional
labeling): [README.md](README.md). Quick version:
`worker` runs the scheduler daemon, `worker <job> [--full] [--trigger]`
runs one job, `worker list` lists them.

## Web tier

Pages, internal API routes (first-party only — no public JSON API),
caching, security headers, read-only database access, and attribution:
[README.md](README.md). Front-page rankings at `/`, item search at
`/items`, item detail at `/items/<id>-<slug>`, and tools at `/recipes`,
`/spread`, `/delta`, `/salvage`, `/bags`, `/forge`, `/exchange`,
`/craft`, `/craft-everything`, and `/guide`.

## Deployment and observability

Production stack (`docker-compose.prod.yml`: web + worker + one-shot
migrate + Postgres, least-privilege DB roles, localhost-only web
port; image published to GHCR from `main` only) and the self-hosted
runbook — Docker Compose stack creation, authenticated staging, backups/restore, update/rollback:
[README.md](README.md). Structured JSON logging, job
staleness thresholds, `/api/health`, and external alerting:
[README.md](README.md).

## License

GNU General Public License (see repository license).

## Notices

Unofficial fansite. Not affiliated with, endorsed, sponsored, or approved by
ArenaNet LLC or NCSOFT Corporation. Game data via the official Guild Wars 2
API.

© ArenaNet LLC. All rights reserved. NCSOFT, ArenaNet, Guild Wars, Guild
Wars 2, GW2, Heart of Thorns, Path of Fire, End of Dragons, Secrets of the
Obscure, Janthir Wilds, Visions of Eternity, and all associated logos,
designs, and composite marks are trademarks or registered trademarks of
NCSOFT Corporation. All other trademarks are the property of their
respective owners.
