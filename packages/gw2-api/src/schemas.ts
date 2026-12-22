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
import type { AccountWallet } from "@gw2api/types/data/account-wallet";
import type { Exchange, Listing, Price } from "@gw2api/types/data/commerce";
import type { Createsubtoken } from "@gw2api/types/data/createsubtoken";
import type { Currency } from "@gw2api/types/data/currency";
import type { Item } from "@gw2api/types/data/item";
import type { Recipe } from "@gw2api/types/data/recipe";
import type { Permission, Tokeninfo } from "@gw2api/types/data/tokeninfo";
import type {
  WizardsVault,
  WizardsVaultListing,
  WizardsVaultObjective,
} from "@gw2api/types/data/wizardsvault";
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
/** Current Wizard's Vault season (`/v2/wizardsvault`, public). */
export type Gw2WizardsVault = WizardsVault;
/** One Astral Reward listing (`/v2/wizardsvault/listings`, public). */
export type Gw2WizardsVaultListing = WizardsVaultListing;
/** One Wizard's Vault objective (`/v2/wizardsvault/objectives`, public). */
export type Gw2WizardsVaultObjective = WizardsVaultObjective;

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
  // Ingredient shape at the pinned (2022-03-09+) schema version. The API
  // occasionally serves the pre-2022 shape ({item_id, count} plus a
  // separate guild_ingredients list) despite the pinned `v`, which used
  // to fail validation for the whole batch; normalize it to the pinned
  // shape instead. Currency ingredients only exist in the pinned shape,
  // so a legacy payload cannot invent them.
  ingredients: z.array(
    z.union([
      loose({ type: z.string(), id, count: id }),
      loose({ item_id: id, count: id }).transform((ingredient) => ({
        ...ingredient,
        type: "Item",
        id: ingredient.item_id,
      })),
    ]),
  ),
  guild_ingredients: z.array(loose({ upgrade_id: id, count: id })).optional(),
}).transform((recipe) => {
  const { guild_ingredients, ...rest } = recipe;
  if (!guild_ingredients?.length) return rest;
  return {
    ...rest,
    ingredients: [
      ...rest.ingredients,
      ...guild_ingredients.map((ingredient) => ({
        ...ingredient,
        type: "GuildUpgrade",
        id: ingredient.upgrade_id,
      })),
    ],
  };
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

// --- Account data (Component 9) -------------------------------------------
// Authenticated, read-only endpoints. The key/subtoken is supplied per
// call by the caller and never stored here. Null slots and zero counts
// are data (empty bank/shared slots, empty material stacks), validated
// as such instead of being treated as errors.

/** Wallet entry (`/v2/account/wallet`): numeric currency id + amount. */
export type Gw2WalletEntry = AccountWallet;
/** Material-storage stack (`/v2/account/materials`), zero counts included. */
export interface Gw2MaterialStack {
  id: number;
  category: number;
  count: number;
  binding?: string | undefined;
  [key: string]: unknown;
}
/** Bank contents (`/v2/account/bank`); empty slots are null. */
export type Gw2Bank = (Gw2ItemStack | null)[];
/** Shared inventory (`/v2/account/inventory`); empty slots are null. */
export type Gw2SharedInventory = (Gw2ItemStack | null)[];

/**
 * One item stack as relied on from bank/shared/character inventories.
 * Extra API fields (skin, upgrades, binding, ...) pass through.
 */
export interface Gw2ItemStack {
  id: number;
  count: number;
  [key: string]: unknown;
}

/** Crafting discipline rating for one character. */
export interface Gw2CharacterCrafting {
  discipline: string;
  rating: number;
  active: boolean;
}

/**
 * Character summary as relied on from `/v2/characters?ids=all`:
 * name, discipline ratings (needs `characters`), and bag contents
 * (needs `inventories` too; absent when the scope is missing).
 */
export interface Gw2Character {
  name: string;
  crafting?: Gw2CharacterCrafting[];
  bags?: ({
    id: number;
    size: number;
    inventory: (Gw2ItemStack | null)[];
  } | null)[];
  [key: string]: unknown;
}

export const walletSchema = z.array(loose({ id, value: id }));

export const materialsSchema = z.array(
  loose({ id, category: id, count: id, binding: z.string().optional() }),
);

const itemStackSchema = loose({ id, count: id });

export const bankSchema = z.array(itemStackSchema.nullable());
export const sharedInventorySchema = z.array(itemStackSchema.nullable());

/** Unlocked recipe ids (`/v2/account/recipes`). */
export const accountRecipesSchema = z.array(id);

/** Daily-crafting ids (`/v2/account/dailycrafting`, `/v2/dailycrafting`). */
export const dailyCraftingSchema = z.array(z.string());

export const charactersSchema = z.array(
  loose({
    name: z.string(),
    crafting: z
      .array(
        loose({
          discipline: z.string(),
          rating: id,
          active: z.boolean(),
        }),
      )
      .optional(),
    bags: z
      .array(
        loose({
          id,
          size: id,
          inventory: z.array(itemStackSchema.nullable()),
        }).nullable(),
      )
      .optional(),
  }),
);

// --- Wizard's Vault (public, no API key) ------------------------------------
// Shapes per the GW2 wiki API docs: the season object carries the listing
// and objective ids currently on offer, a listing is an item stack priced
// in Astral Acclaim, and an objective is a title/track/acclaim reward.
// `type` and `track` are plain strings here (see the header note on
// enum-like fields), so a new shelf or track never breaks parsing. Note
// the public listing has no purchase-limit field: limits and per-account
// purchases only exist in game / behind an API key.

export const wizardsVaultSchema = loose({
  title: z.string(),
  start: z.string(),
  end: z.string(),
  listings: z.array(id),
  objectives: z.array(id),
});

export const wizardsVaultListingSchema = loose({
  id,
  item_id: id,
  item_count: id,
  type: z.string(),
  cost: id,
});

export const wizardsVaultObjectiveSchema = loose({
  id,
  title: z.string(),
  track: z.string(),
  acclaim: id,
});
