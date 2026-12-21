# GW2 Tools

Unofficial Guild Wars 2 crafting and trading-post profit tools: what is
worth crafting, flipping, salvaging, or opening right now, priced from
the official GW2 API.

Inspired by gw2profits.com.

## Run it

You need Docker with Compose. Save
[`docker-compose.prod.yml`](docker-compose.prod.yml) as `compose.yaml`,
copy [`.env.example`](.env.example) to `.env`, fill in the required
variables below, then:

    docker compose pull
    docker compose up -d

The web tier binds `127.0.0.1:3210` (set `WEB_PORT` to change it). Put
your own reverse proxy in front if you want it reachable from elsewhere.
First start takes a while: the worker applies database migrations,
then pulls the item and recipe catalogs and a full cycle of prices
before the rankings fill in. The web tier starts once the worker is
healthy (bootstrap done, scheduler up). `GET /api/health` reports
data freshness and per-job status.

Update by pulling again and restarting:

    docker compose pull && docker compose up -d

`GW2_IMAGE_TAG` defaults to `latest`; pin `sha-<short>` to roll back to
an exact build.

## Configuration

All configuration is in `.env`. Generate secrets with
`openssl rand -hex 32`.

| Variable                                                  | Required | What it does                                                                   |
| --------------------------------------------------------- | -------- | ------------------------------------------------------------------------------ |
| `POSTGRES_PASSWORD`                                       | yes      | Database owner password (worker startup migrations/roles)                      |
| `GW2_WEB_PASSWORD`                                        | yes      | Password for the web tier's read-only DB role                                  |
| `GW2_WORKER_PASSWORD`                                     | yes      | Password for the worker's DB role                                              |
| `ACCOUNT_SESSION_SECRET`                                  | yes      | Signs the account-session cookie                                               |
| `POSTGRES_DB` / `POSTGRES_USER`                           | no       | Database name / owner (default `gw2`)                                          |
| `WEB_PORT`                                                | no       | Host port for the web tier (default `3210`)                                    |
| `GW2_IMAGE_TAG`                                           | no       | Image tag to run (default `latest`)                                            |
| `HEARTBEAT_PUSH_URL`                                      | no       | URL the worker pings each cycle (`status=up/down`); unset disables             |
| `TRUST_PROXY_HEADERS`                                     | no       | Set `true` behind a trusted reverse proxy (default `true` in the prod compose) |
| `TURNSTILE_SECRET_KEY` + `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | no       | Cloudflare Turnstile bot check on the account form; set both or neither        |

## API keys

The account page accepts a GW2 API key to personalize crafting costs
around what you own. The key is sent once, used server-side to mint a
scoped, two-hour subtoken, and then discarded: it is never stored in
the database, a cookie, or a log. The browser holds only the subtoken,
in a signed httpOnly cookie.

## Develop

pnpm monorepo (Node 24): `apps/web` (Next.js), `apps/worker`
(ingestion and compute), `packages/core` (calculation logic),
`packages/db` (Drizzle schema and migrations), `packages/gw2-api`
(typed API client).

    cp .env.example .env   # set POSTGRES_PASSWORD
    docker compose up --build

Web on http://localhost:3000. Checks: `pnpm typecheck`, `pnpm lint`,
`pnpm format:check`, `pnpm test`, `pnpm build`.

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
