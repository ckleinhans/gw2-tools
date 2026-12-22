import { describe, expect, it } from "vitest";

import {
  contentsCompleteness,
  guaranteedYieldObservations,
  resolveYields,
  type YieldObservation,
} from "./yields.js";

const NOW = new Date("2026-12-21T00:00:00.000Z");

interface Row extends YieldObservation {
  drop: string;
}

const keyOf = (row: Row) => row.drop;

describe("resolveYields", () => {
  it("resolves duplicate sources to one canonical yield, never a sum", () => {
    const resolved = resolveYields<Row>(
      [
        {
          drop: "ecto",
          averageCount: 0.9,
          sampleSize: 500,
          source: "wiki",
          observedAt: "2026-12-01",
        },
        {
          drop: "ecto",
          averageCount: 0.8,
          sampleSize: 2000,
          source: "curated-2026",
          observedAt: "2026-07-01",
        },
      ],
      keyOf,
      { now: NOW },
    );
    expect(resolved.size).toBe(1);
    const ecto = resolved.get("ecto")!;
    // Larger sample wins even though it is older; count is the
    // winner's, not 0.9 + 0.8.
    expect(ecto.winner.source).toBe("curated-2026");
    expect(ecto.winner.averageCount).toBe(0.8);
    expect(ecto.sources).toEqual(["curated-2026", "wiki"]);
    expect(ecto.observationCount).toBe(2);
    expect(ecto.confidence).toBe("high");
    expect(ecto.stale).toBe(false);
  });

  it("prefers a newer observation when samples are comparable", () => {
    const resolved = resolveYields<Row>(
      [
        {
          drop: "ore",
          averageCount: 2,
          sampleSize: 1000,
          source: "old",
          observedAt: "2022-01-01",
        },
        {
          drop: "ore",
          averageCount: 1.5,
          sampleSize: 600,
          source: "new",
          observedAt: "2026-11-01",
        },
      ],
      keyOf,
      { now: NOW },
    );
    expect(resolved.get("ore")!.winner.source).toBe("new");
  });

  it("labels confidence and staleness honestly", () => {
    const resolved = resolveYields<Row>(
      [
        {
          drop: "a",
          averageCount: 1,
          sampleSize: 50,
          source: "wiki",
          observedAt: "2024-01-01",
        },
        { drop: "b", averageCount: 1, sampleSize: null, source: "wiki" },
        {
          drop: "c",
          averageCount: 1,
          sampleSize: 250,
          source: "wiki",
          observedAt: "2026-12-01",
        },
      ],
      keyOf,
      { now: NOW },
    );
    expect(resolved.get("a")).toMatchObject({
      confidence: "low",
      stale: true,
    });
    expect(resolved.get("b")).toMatchObject({
      confidence: "unknown",
      stale: false,
    });
    expect(resolved.get("c")).toMatchObject({
      confidence: "medium",
      stale: false,
    });
  });

  it("boosts a preferred method and penalizes a different one", () => {
    const rows: Row[] = [
      {
        drop: "ecto",
        averageCount: 0.9,
        sampleSize: 1000,
        source: "wiki",
        method: "copper-fed",
      },
      {
        drop: "ecto",
        averageCount: 0.8,
        sampleSize: 600,
        source: "curated",
        method: "silver-fed",
      },
    ];
    const resolved = resolveYields(rows, keyOf, {
      now: NOW,
      preferredMethod: "silver-fed",
    });
    expect(resolved.get("ecto")!.winner.source).toBe("curated");
  });

  it("drops invalid average counts", () => {
    const resolved = resolveYields<Row>(
      [
        { drop: "a", averageCount: 0, sampleSize: 10, source: "wiki" },
        { drop: "b", averageCount: Number.NaN, sampleSize: 10, source: "x" },
      ],
      keyOf,
      { now: NOW },
    );
    expect(resolved.size).toBe(0);
  });
});

describe("guaranteedYieldObservations", () => {
  it("turns exact guaranteed contents into yields and ignores Chance/Choice", () => {
    const observations = guaranteedYieldObservations([
      {
        containerItemId: 10,
        dropItemId: 2,
        currencyId: null,
        chance: "Guaranteed",
        quantityMin: 3,
        quantityMax: 3,
        source: "gw2treasures",
      },
      {
        containerItemId: 10,
        dropItemId: 3,
        currencyId: null,
        chance: "Chance",
        quantityMin: 1,
        quantityMax: 1,
        source: "gw2treasures",
      },
      {
        containerItemId: 10,
        dropItemId: null,
        currencyId: "karma",
        chance: "Guaranteed",
        quantityMin: 10,
        quantityMax: 50,
        source: "gw2treasures",
      },
      {
        containerItemId: 10,
        dropItemId: 4,
        currencyId: null,
        chance: "Choice",
        quantityMin: 1,
        quantityMax: 1,
        source: "gw2treasures",
      },
    ]);
    expect(observations).toHaveLength(1);
    expect(observations[0]).toMatchObject({
      containerItemId: 10,
      dropItemId: 2,
      averageCount: 3,
      source: "gw2treasures",
    });
  });
});

describe("contentsCompleteness", () => {
  it("flags Chance contents without yields and unlisted yield drops", () => {
    const result = contentsCompleteness(
      [
        {
          containerItemId: 10,
          dropItemId: 2,
          currencyId: null,
          chance: "Guaranteed",
          quantityMin: 1,
          quantityMax: 1,
          source: "gw2treasures",
        },
        {
          containerItemId: 10,
          dropItemId: 3,
          currencyId: null,
          chance: "Chance",
          quantityMin: 1,
          quantityMax: 1,
          source: "gw2treasures",
        },
      ],
      new Set(["item:2", "item:99"]),
    );
    expect(result).toEqual({
      missingYieldContents: 1,
      unlistedYieldDrops: 1,
    });
  });

  it("does not flag unlisted drops when there is no contents record", () => {
    expect(contentsCompleteness([], new Set(["item:2"]))).toEqual({
      missingYieldContents: 0,
      unlistedYieldDrops: 0,
    });
  });
});
