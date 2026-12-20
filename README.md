# gw2-tools

Guild Wars 2 crafting-profit calculator. Inspired by gw2profits.com.

## Architecture

- Plain original page scripts (no framework): `the original implementation`, `the original implementation`,
  `the original implementation`, `the original implementation`, `the original implementation`, salvage/bag calculators, `the original implementation` API.
- MySQL/MariaDB via mysqli. Schema in `schema.sql` (14 tables, structure only;
  item/recipe/price data is regenerated from the GW2 API by the cron scripts).
- Cron scripts (`cron scripts`) download item/recipe data and prices from
  api.guildwars2.com in pages, and recompute crafting costs. They are gated by
  a `CRON_SECRET` environment variable passed as `?code=...`.

## Running locally

    cp .env.example .env   # set DB_PASSWORD, DB_ROOT_PASSWORD, CRON_SECRET
    docker compose up -d

Site on http://localhost:8082. First boot imports `schema.sql`; data tables
start empty until the cron download scripts have run.

## Security status (initial version, Dec 2026)

Configuration comes from the environment:
`the original implementation` reads environment variables, cron gate moved from a literal
string to `CRON_SECRET`, `the original implementation`/`the original implementation` debug pages excluded.

Still TODO before any public exposure: prepared statements throughout
(222 raw queries, 0 prepared), output escaping audit, compatibility pass. Keep it private until then.
