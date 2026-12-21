import { describe, expect, it } from "vitest";

import {
  crossCheckContainerContents,
  crossCheckForgeRecipes,
  type LocalContainerDrop,
  type LocalForgeRecipe,
} from "./treasures-crosscheck.js";
import type {
  TreasuresContainerContents,
  TreasuresForgeRecipe,
} from "./treasures.js";

describe("crossCheckContainerContents", () => {
  const treasures: TreasuresContainerContents[] = [
    {
      id: 100,
      contents: [
        { type: "Item", id: 200, quantity: 3, chance: "Guaranteed" },
        { type: "Item", id: 201, quantity: 1, chance: "Chance" },
        { type: "Item", id: 202, quantity: 1, chance: "Choice" },
        { type: "Currency", id: 2, min: 100, max: 200 },
      ],
    },
  ];
  const local: LocalContainerDrop[] = [
    { containerItemId: 100, dropItemId: 200, averageCount: 3 },
    // Chance drop: presence agrees even though the measured average
    // (0.05) says nothing like the listed quantity (1) — contents are
    // not probabilities.
    { containerItemId: 100, dropItemId: 201, averageCount: 0.05 },
    { containerItemId: 100, currencyId: "karma", averageCount: 150 },
    { containerItemId: 100, dropItemId: 203, averageCount: 0.5 },
    // Different container, not checked: must be ignored entirely.
    { containerItemId: 999, dropItemId: 200, averageCount: 1 },
  ];

  it("reports agreements, missing, and extra drops", () => {
    const report = crossCheckContainerContents(treasures, local, {
      currencySlugById: new Map([[2, "karma"]]),
    });

    expect(report.agreements).toEqual([
      { containerItemId: 100, dropItemId: 200, chance: "Guaranteed" },
      { containerItemId: 100, dropItemId: 201, chance: "Chance" },
      { containerItemId: 100, currencyId: "karma" },
    ]);
    expect(report.missingLocally).toEqual([
      {
        containerItemId: 100,
        dropItemId: 202,
        chance: "Choice",
        quantity: 1,
      },
    ]);
    expect(report.extraLocally).toEqual([
      { containerItemId: 100, dropItemId: 203, averageCount: 0.5 },
    ]);
    expect(report.quantityMismatches).toEqual([]);
    expect(report.unmappedCurrencies).toEqual([]);
    expect(report.summary).toEqual({
      containersChecked: 1,
      agreements: 3,
      missingLocally: 1,
      extraLocally: 1,
      quantityMismatches: 0,
      unmappedCurrencies: 0,
    });
  });

  it("flags a guaranteed quantity that disagrees with the local average", () => {
    const report = crossCheckContainerContents(treasures, [
      { containerItemId: 100, dropItemId: 200, averageCount: 2 },
    ]);

    expect(report.quantityMismatches).toEqual([
      {
        containerItemId: 100,
        dropItemId: 200,
        guaranteedQuantity: 3,
        localAverageCount: 2,
      },
    ]);
    // The drop itself still agrees on presence.
    expect(report.agreements).toContainEqual({
      containerItemId: 100,
      dropItemId: 200,
      chance: "Guaranteed",
    });
  });

  it("reports unmapped currencies instead of guessing", () => {
    const report = crossCheckContainerContents(treasures, local);

    expect(report.unmappedCurrencies).toEqual([
      { containerItemId: 100, currencyId: 2 },
    ]);
    // Without a mapping the local karma row cannot agree, so it is
    // extra for this checked container.
    expect(report.extraLocally).toContainEqual({
      containerItemId: 100,
      currencyId: "karma",
      averageCount: 150,
    });
  });

  it("treats a container with empty contents as checked", () => {
    const report = crossCheckContainerContents(
      [{ id: 100, contents: [] }],
      local,
    );

    expect(report.summary.containersChecked).toBe(1);
    expect(report.agreements).toEqual([]);
    expect(report.extraLocally).toHaveLength(4);
  });

  it("does not double-count a container listed twice", () => {
    const report = crossCheckContainerContents(
      [...treasures, ...treasures],
      local,
      { currencySlugById: new Map([[2, "karma"]]) },
    );

    expect(report.summary).toEqual({
      containersChecked: 1,
      agreements: 3,
      missingLocally: 1,
      extraLocally: 1,
      quantityMismatches: 0,
      unmappedCurrencies: 0,
    });
  });
});

describe("crossCheckForgeRecipes", () => {
  const treasures: TreasuresForgeRecipe[] = [
    {
      outputItemId: 300,
      outputQuantity: 1,
      ingredients: [
        { itemId: 302, quantity: 5 },
        { itemId: 301, quantity: 250 },
      ],
    },
    {
      // Material promotion: yield is a range.
      outputItemId: 310,
      outputMin: 7,
      outputMax: 40,
      ingredients: [{ itemId: 311, quantity: 50 }],
    },
    {
      outputItemId: 320,
      ingredients: [{ itemId: 321, quantity: 1 }],
    },
  ];
  const local: LocalForgeRecipe[] = [
    {
      // Same recipe, ingredients in the other order.
      outputItemId: 300,
      outputCount: 1,
      ingredients: [
        { kind: "item", itemId: 301, count: 250 },
        { kind: "item", itemId: 302, count: 5 },
      ],
    },
    {
      outputItemId: 310,
      outputCount: 20,
      ingredients: [{ kind: "item", itemId: 311, count: 50 }],
    },
    {
      // Local-only recipe for a checked output.
      outputItemId: 300,
      outputCount: 1,
      ingredients: [{ kind: "item", itemId: 399, count: 1 }],
    },
    {
      // Unchecked output: ignored.
      outputItemId: 999,
      outputCount: 1,
      ingredients: [{ kind: "item", itemId: 998, count: 1 }],
    },
  ];

  it("reports agreements, missing, and extra recipes", () => {
    const report = crossCheckForgeRecipes(treasures, local);

    expect(report.agreements).toEqual([
      {
        outputItemId: 300,
        ingredients: [
          { itemId: 301, quantity: 250 },
          { itemId: 302, quantity: 5 },
        ],
      },
      { outputItemId: 310, ingredients: [{ itemId: 311, quantity: 50 }] },
    ]);
    expect(report.missingLocally).toEqual([
      { outputItemId: 320, ingredients: [{ itemId: 321, quantity: 1 }] },
    ]);
    expect(report.extraLocally).toEqual([
      {
        outputItemId: 300,
        ingredients: [{ itemId: 399, quantity: 1 }],
        outputCount: 1,
      },
    ]);
    expect(report.summary).toEqual({
      outputsChecked: 3,
      agreements: 2,
      missingLocally: 1,
      extraLocally: 1,
    });
  });

  it("counts local recipes as extra for outputs with no treasures recipe", () => {
    const report = crossCheckForgeRecipes([], local, {
      checkedOutputItemIds: [300],
    });

    expect(report.summary.outputsChecked).toBe(1);
    expect(report.extraLocally).toHaveLength(2);
    expect(report.missingLocally).toEqual([]);
  });

  it("does not agree when quantities or yield differ", () => {
    const report = crossCheckForgeRecipes(
      [
        {
          outputItemId: 300,
          outputQuantity: 10,
          ingredients: [{ itemId: 301, quantity: 250 }],
        },
      ],
      [
        {
          outputItemId: 300,
          outputCount: 1,
          ingredients: [{ kind: "item", itemId: 301, count: 250 }],
        },
      ],
    );

    expect(report.agreements).toEqual([]);
    expect(report.missingLocally).toHaveLength(1);
    expect(report.extraLocally).toHaveLength(1);
  });

  it("never agrees with a local currency ingredient", () => {
    const report = crossCheckForgeRecipes(
      [
        {
          outputItemId: 300,
          ingredients: [{ itemId: 301, quantity: 1 }],
        },
      ],
      [
        {
          outputItemId: 300,
          outputCount: 1,
          ingredients: [
            { kind: "item", itemId: 301, count: 1 },
            { kind: "currency", currencyId: "karma", count: 100 },
          ],
        },
      ],
    );

    expect(report.agreements).toEqual([]);
    expect(report.extraLocally[0]?.ingredients).toContainEqual({
      currencyId: "karma",
      quantity: 100,
    });
  });

  it("sums repeated ingredients before comparing", () => {
    const report = crossCheckForgeRecipes(
      [
        {
          outputItemId: 300,
          ingredients: [
            { itemId: 301, quantity: 250 },
            { itemId: 301, quantity: 250 },
          ],
        },
      ],
      [
        {
          outputItemId: 300,
          outputCount: 1,
          ingredients: [{ kind: "item", itemId: 301, count: 500 }],
        },
      ],
    );

    expect(report.agreements).toHaveLength(1);
  });
});
