/**
 * Manual smoke check against the live GW2 API (unauthenticated).
 *
 * Not run in CI or by the test suite — tests mock fetch. Run it by hand
 * when changing the client or the pinned schema version:
 *
 *   pnpm --filter @gw2-tools/gw2-api smoke
 */
import { Gw2ApiClient } from "../src/index.js";

const client = new Gw2ApiClient();

const build = await client.build();
console.log(`build: ${build.id}`);

const { items, missingIds } = await client.items([19721, 24277, 999_999_999]);
for (const item of items) {
  console.log(`item ${item.id}: ${item.name} (${item.rarity} ${item.type})`);
}
console.log(`missing: ${missingIds.join(", ") || "none"}`);

const { items: prices } = await client.prices([19721]);
const price = prices[0];
if (price) {
  console.log(
    `item ${price.id} prices: buy ${price.buys.unit_price} / ` +
      `sell ${price.sells.unit_price} copper`,
  );
}
