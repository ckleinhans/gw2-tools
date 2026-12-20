# @gw2-tools/gw2-api

Thin typed client for the official [Guild Wars 2 API](https://wiki.guildwars2.com/wiki/API:Main),
used by the worker to ingest items, recipes, and trading-post data.

## Usage

```ts
import { Gw2ApiClient } from "@gw2-tools/gw2-api";

const client = new Gw2ApiClient();

const build = await client.build();
const ids = await client.itemIds();
const { items, missingIds } = await client.items(ids); // chunked at 200/request
const page = await client.pricesPage({ page: 0, pageSize: 200 });
const quote = await client.coinsToGems(10_000);

// Authenticated calls take the key per call; it is never stored.
const info = await client.tokenInfo(apiKey);
const { subtoken } = await client.createSubtoken(apiKey, {
  permissions: ["account", "wallet"],
  expire: new Date(Date.now() + 60 * 60 * 1000),
});
```

Endpoints: `build`, `itemIds`/`items`/`itemsPage`,
`recipeIds`/`recipes`/`recipesPage`, `priceIds`/`prices`/`pricesPage`,
`listingIds`/`listings`/`listingsPage`, `coinsToGems`/`gemsToCoins`,
`currencyIds`/`currencies`/`currenciesPage`, `tokenInfo`,
`createSubtoken`, `account`, and the account-data endpoints
`accountWallet`, `accountMaterials`, `accountBank`,
`accountInventory` (shared slots), `accountRecipes`,
`accountDailyCrafting`, `dailyCraftingIds` (public), and
`charactersAll` (discipline ratings + bags in one call). Anything else can go through the low-level
`client.http.request(path, zodSchema, options)` escape hatch.

## Design

- **Schema version pinned.** Every request sends `v=2022-03-23T19:00:00.000Z`
  (configurable via `schemaVersion`), so an ArenaNet schema change cannot
  reshape payloads under a running worker; upgrading is a deliberate code
  change. Response types come from `@gw2api/types` at that version.
- **Validation at the boundary.** Zod schemas check the fields this project
  relies on and pass unknown fields through, so new API fields never break
  ingestion while a reshaped relied-on field throws `Gw2ValidationError`.
- **Rate limiting.** Token bucket, 300 requests/minute by default
  (`requestsPerMinute`), FIFO queue when empty; every attempt including
  retries takes a token.
- **Retries.** 429/5xx/network/timeout retry with exponential backoff and
  jitter, honouring `Retry-After`; other 4xx fail immediately. Defaults:
  3 retries, 15s per-request timeout (`maxRetries`, `timeoutMs`).
- **Bulk semantics.** ID fetches chunk at 200/request. Unknown IDs are
  reported as `missingIds` (HTTP 206 partial content, or 404 when a whole
  chunk is unknown) instead of failing the batch.
- **Auth hygiene.** API keys are per-call only, sent as
  `Authorization: Bearer`, never stored on the client, never in URLs, and
  redacted from all error messages.
- **Typed errors.** `Gw2HttpError` (with `status`), `Gw2RateLimitError`,
  `Gw2TimeoutError`, `Gw2NetworkError`, `Gw2ValidationError`.

Fetch, clock, sleep, and jitter randomness are injectable via constructor
options, which is how the test suite runs with no live network.

## Smoke check

Optional manual check against the live API (unauthenticated; not run in
CI or by `pnpm test`):

    pnpm --filter @gw2-tools/gw2-api smoke

It fetches the current build, a few items (including one bogus ID to show
`missingIds`), and a price summary.
