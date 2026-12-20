/**
 * Response schemas and types for the endpoints this client wraps.
 *
 * Types come from `@gw2api/types` at the pinned schema version. Zod schemas
 * validate the fields this project relies on and pass everything else
 * through untouched (`looseObject`), so new API fields never break
 * ingestion, while a reshaped or missing relied-on field fails loudly at
 * the boundary instead of corrupting stored data. Enum-like fields are
 * validated as plain strings for the same reason: ArenaNet adds item
 * types, rarities, and disciplines over time.
 *
 * The cast from parsed output to the `@gw2api/types` type is the one
 * deliberate trust boundary: zod guarantees the relied-on fields, and the
 * upstream type describes the full documented payload at the pinned
 * schema version.
 */
import type { Account } from "@gw2api/types/data/account";
import type { Exchange, Listing, Price } from "@gw2api/types/data/commerce";
import type { Createsubtoken } from "@gw2api/types/data/createsubtoken";
import type { Currency } from "@gw2api/types/data/currency";
import type { Item } from "@gw2api/types/data/item";
import type { Recipe } from "@gw2api/types/data/recipe";
import type { Permission, Tokeninfo } from "@gw2api/types/data/tokeninfo";
import { z } from "zod";

import type { PINNED_SCHEMA_VERSION } from "./http.js";

/** Item at the pinned schema version (`/v2/items`). */
export type Gw2Item = Item<typeof PINNED_SCHEMA_VERSION>;
/** Recipe at the pinned schema version (`/v2/recipes`). */
export type Gw2Recipe = Recipe<typeof PINNED_SCHEMA_VERSION>;
/** Trading-post price summary (`/v2/commerce/prices`). */
export type Gw2Price = Price;
/** Trading-post listings (`/v2/commerce/listings`). */
export type Gw2Listing = Listing;
/** Currency exchange quote (`/v2/commerce/exchange/*`). */
export type Gw2Exchange = Exchange;
/** Currency (`/v2/currencies`). */
export type Gw2Currency = Currency;
/** API-key permission scope, e.g. `account`, `wallet`, `tradingpost`. */
export type Gw2Permission = Permission;
/** Token info at the pinned schema version (`/v2/tokeninfo`). */
export type Gw2TokenInfo = Tokeninfo<typeof PINNED_SCHEMA_VERSION>;
/** Subtoken creation result (`/v2/createsubtoken`). Treat as a secret. */
export type Gw2Subtoken = Createsubtoken;
/** Account at the pinned schema version (`/v2/account`). */
export type Gw2Account = Account<typeof PINNED_SCHEMA_VERSION>;

const id = z.number().int();
const loose = z.looseObject;

export const buildSchema = loose({ id });
export type Gw2Build = z.infer<typeof buildSchema>;

export const idListSchema = z.array(id);

export const itemSchema = loose({
  id,
  name: z.string(),
  chat_link: z.string(),
  type: z.string(),
  rarity: z.string(),
  level: id,
  vendor_value: id,
  flags: z.array(z.string()),
  game_types: z.array(z.string()),
  restrictions: z.array(z.string()),
  icon: z.string().optional(),
  description: z.string().optional(),
  default_skin: id.optional(),
  details: loose({
    type: z.string().optional(),
    defense: z.number().optional(),
    min_power: z.number().optional(),
    max_power: z.number().optional(),
    suffix_item_id: id.optional(),
    recipe_id: id.optional(),
    skins: z.array(id).optional(),
  }).optional(),
});

export const recipeSchema = loose({
  id,
  chat_link: z.string(),
  type: z.string(),
  disciplines: z.array(z.string()),
  flags: z.array(z.string()),
  min_rating: id,
  output_item_id: id,
  output_item_count: id,
  output_upgrade_id: id.optional(),
  time_to_craft_ms: id,
  // Ingredient shape at the pinned (2022-03-09+) schema version.
  ingredients: z.array(
    loose({
      type: z.string(),
      id,
      count: id,
    }),
  ),
});

const priceDetailSchema = loose({
  quantity: id,
  unit_price: id,
});

export const priceSchema = loose({
  id,
  whitelisted: z.boolean(),
  buys: priceDetailSchema,
  sells: priceDetailSchema,
});

export const listingSchema = loose({
  id,
  buys: z.array(loose({ listings: id, quantity: id, unit_price: id })),
  sells: z.array(loose({ listings: id, quantity: id, unit_price: id })),
});

export const exchangeSchema = loose({
  coins_per_gem: z.number(),
  quantity: id,
});

export const currencySchema = loose({
  id,
  name: z.string(),
  description: z.string(),
  order: id,
  icon: z.string().optional(),
});

export const tokenInfoSchema = loose({
  id: z.string(),
  name: z.string(),
  permissions: z.array(z.string()),
  type: z.string().optional(),
  expires_at: z.string().optional(),
  issued_at: z.string().optional(),
  urls: z.array(z.string()).optional(),
});

export const subtokenSchema = loose({
  subtoken: z.string(),
});

export const accountSchema = loose({
  id: z.string(),
  name: z.string(),
  age: id,
  world: id,
  guilds: z.array(z.string()),
  guild_leader: z.array(z.string()).optional(),
  created: z.string(),
  access: z.array(z.string()),
  commander: z.boolean(),
  last_modified: z.string().optional(),
});
