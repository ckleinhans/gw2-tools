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

    pnpm install
    pnpm dev          # web app on http://localhost:3000

Checks (also run in CI):

    pnpm typecheck
    pnpm lint
    pnpm format:check
    pnpm test
    pnpm build

Docker Compose stack (web + worker + Postgres) lands with the deployment
component; until then the web app runs standalone with placeholder content.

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
