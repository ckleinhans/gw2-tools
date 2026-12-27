import * as schema from "@gw2-tools/db";
import { describe, expect, it } from "vitest";

import { getItemAcquisition } from "@/server/queries";
import { freshSeededDb } from "@/test-utils";

describe("getItemAcquisition", () => {
  it("lists containers and salvage sources for an item", async () => {
    const db = await freshSeededDb();
    // Seeded salvage: Iron Ingot (19683) salvages into Iron Ore.
    await db.insert(schema.containerContents).values({
      containerItemId: 999002,
      dropItemId: 19699,
      chance: "Chance",
      quantityMin: 1,
      quantityMax: 3,
      source: "wiki",
    });

    const acquisition = await getItemAcquisition(db, 19699);
    expect(acquisition.containedIn).toEqual([
      expect.objectContaining({
        itemId: 999002,
        name: "Test Bag of Gear",
        chance: "Chance",
        quantityMin: 1,
        quantityMax: 3,
      }),
    ]);
    expect(acquisition.salvagedFrom).toEqual([
      expect.objectContaining({ itemId: 19683, averageCount: 1.5 }),
    ]);
  });

  it("is empty without a database or sources", async () => {
    expect(await getItemAcquisition(null, 19699)).toEqual({
      containedIn: [],
      salvagedFrom: [],
    });
    const db = await freshSeededDb();
    expect(await getItemAcquisition(db, 19750)).toEqual({
      containedIn: [],
      salvagedFrom: [],
    });
  });
});
