import { describe, expect, it } from "vitest";

import {
  GOLD_NODE_ID,
  bestConversionPath,
  bestConversionPaths,
  conversionRate,
  currencyNodeId,
  itemNodeId,
  merchantSaleEdge,
  tradingPostNetCopper,
  tradingPostSaleEdge,
  type ConversionGraphEdge,
} from "./conversion-graph.js";
import { rational } from "./rational.js";

function edge(
  partial: Partial<ConversionGraphEdge> &
    Pick<ConversionGraphEdge, "id" | "from" | "to">,
): ConversionGraphEdge {
  return {
    inputAmount: rational(1n),
    outputAmount: rational(1n),
    kind: "exchange",
    ...partial,
  };
}

describe("conversion graph best route", () => {
  it("follows a multi-hop chain and reports every step's amounts", () => {
    // 1 laurel -> 10 karma; 100 karma -> 1 item; item sells for 250c.
    // Per laurel: 10 karma = 1/10 item = 25c.
    const paths = bestConversionPaths([
      edge({
        id: "laurel-karma",
        from: currencyNodeId("laurel"),
        to: currencyNodeId("karma"),
        outputAmount: rational(10n),
      }),
      edge({
        id: "karma-item",
        from: currencyNodeId("karma"),
        to: itemNodeId(42),
        inputAmount: rational(100n),
        kind: "vendor",
      }),
      edge({
        id: "item-gold",
        from: itemNodeId(42),
        to: GOLD_NODE_ID,
        outputAmount: rational(250n),
        kind: "trading-post",
      }),
    ]);
    const laurel = paths.get(currencyNodeId("laurel"))!;
    expect(laurel.valuePerUnit).toEqual(rational(25n));
    expect(laurel.steps.map((step) => step.edge.id)).toEqual([
      "laurel-karma",
      "karma-item",
      "item-gold",
    ]);
    expect(laurel.steps[1]!.amountInPerUnit).toEqual(rational(10n));
    expect(laurel.steps[1]!.amountOutPerUnit).toEqual(rational(1n, 10n));
    expect(laurel.steps[2]!.amountOutPerUnit).toEqual(rational(25n));
    expect(paths.get(GOLD_NODE_ID)?.valuePerUnit).toEqual(rational(1n));
  });

  it("picks the best of competing routes, deterministically on ties", () => {
    const edges = [
      edge({
        id: "b-route",
        from: currencyNodeId("karma"),
        to: GOLD_NODE_ID,
        inputAmount: rational(100n),
        outputAmount: rational(50n),
      }),
      edge({
        id: "a-route",
        from: currencyNodeId("karma"),
        to: GOLD_NODE_ID,
        inputAmount: rational(200n),
        outputAmount: rational(100n),
      }),
      edge({
        id: "worse",
        from: currencyNodeId("karma"),
        to: GOLD_NODE_ID,
        inputAmount: rational(100n),
        outputAmount: rational(40n),
      }),
    ];
    // a-route and b-route both yield 1/2c per karma; fewer hops tie,
    // then the smaller edge id wins regardless of input order.
    for (const input of [edges, [...edges].reverse()]) {
      const karma = bestConversionPath(input, currencyNodeId("karma"));
      expect(karma.valuePerUnit).toEqual(rational(1n, 2n));
      expect(karma.steps[0]!.edge.id).toBe("a-route");
    }
  });

  it("prefers fewer hops when values tie", () => {
    const karma = bestConversionPath(
      [
        edge({
          id: "direct",
          from: currencyNodeId("karma"),
          to: GOLD_NODE_ID,
          outputAmount: rational(10n),
        }),
        edge({
          id: "via",
          from: currencyNodeId("karma"),
          to: currencyNodeId("laurel"),
        }),
        edge({
          id: "laurel-gold",
          from: currencyNodeId("laurel"),
          to: GOLD_NODE_ID,
          outputAmount: rational(10n),
        }),
      ],
      currencyNodeId("karma"),
    );
    expect(karma.steps.map((step) => step.edge.id)).toEqual(["direct"]);
  });

  it("unpriced nodes are null with no path, never zero", () => {
    const paths = bestConversionPaths([
      edge({
        id: "dead-end",
        from: currencyNodeId("karma"),
        to: itemNodeId(7),
        kind: "vendor",
      }),
    ]);
    expect(paths.get(currencyNodeId("karma"))?.valuePerUnit).toBeNull();
    expect(paths.get(currencyNodeId("karma"))?.steps).toEqual([]);
    expect(
      bestConversionPath([], currencyNodeId("missing")).valuePerUnit,
    ).toBeNull();
  });

  it("a value-creating cycle cannot inflate or loop", () => {
    // a -> b doubles, b -> a doubles, b -> gold pays 10c. The honest
    // simple-path values are b = 10c and a = 20c (a -> b -> gold);
    // looping a -> b -> a -> b ... must not compound.
    const paths = bestConversionPaths([
      edge({
        id: "a-b",
        from: currencyNodeId("a"),
        to: currencyNodeId("b"),
        outputAmount: rational(2n),
      }),
      edge({
        id: "b-a",
        from: currencyNodeId("b"),
        to: currencyNodeId("a"),
        outputAmount: rational(2n),
      }),
      edge({
        id: "b-gold",
        from: currencyNodeId("b"),
        to: GOLD_NODE_ID,
        outputAmount: rational(10n),
      }),
    ]);
    expect(paths.get(currencyNodeId("b"))?.valuePerUnit).toEqual(rational(10n));
    expect(paths.get(currencyNodeId("a"))?.valuePerUnit).toEqual(rational(20n));
    expect(
      paths.get(currencyNodeId("a"))?.steps.map((step) => step.edge.id),
    ).toEqual(["a-b", "b-gold"]);
  });

  it("a cycle with no exit prices nothing", () => {
    const paths = bestConversionPaths([
      edge({
        id: "a-b",
        from: currencyNodeId("a"),
        to: currencyNodeId("b"),
        outputAmount: rational(2n),
      }),
      edge({
        id: "b-a",
        from: currencyNodeId("b"),
        to: currencyNodeId("a"),
        outputAmount: rational(2n),
      }),
    ]);
    expect(paths.get(currencyNodeId("a"))?.valuePerUnit).toBeNull();
    expect(paths.get(currencyNodeId("b"))?.valuePerUnit).toBeNull();
  });

  it("respects maxDepth", () => {
    const chain = [
      edge({ id: "1", from: "n1", to: "n2" }),
      edge({ id: "2", from: "n2", to: "n3" }),
      edge({
        id: "3",
        from: "n3",
        to: GOLD_NODE_ID,
        outputAmount: rational(5n),
      }),
    ];
    expect(bestConversionPath(chain, "n1").valuePerUnit).toEqual(rational(5n));
    expect(
      bestConversionPath(chain, "n1", { maxDepth: 2 }).valuePerUnit,
    ).toBeNull();
    expect(() => bestConversionPaths(chain, { maxDepth: 0 })).toThrow(
      RangeError,
    );
  });

  it("rejects malformed edges instead of pricing nonsense", () => {
    expect(() =>
      bestConversionPaths([
        edge({
          id: "zero-in",
          from: "a",
          to: GOLD_NODE_ID,
          inputAmount: rational(0n),
        }),
      ]),
    ).toThrow(RangeError);
    expect(() =>
      bestConversionPaths([
        edge({ id: "dup", from: "a", to: GOLD_NODE_ID }),
        edge({ id: "dup", from: "b", to: GOLD_NODE_ID }),
      ]),
    ).toThrow(RangeError);
    expect(() =>
      bestConversionPaths([
        edge({
          id: "bad-cap",
          from: "a",
          to: GOLD_NODE_ID,
          cap: { maxInputAmount: rational(0n), period: "day" },
        }),
      ]),
    ).toThrow(RangeError);
  });
});

describe("conversion graph caps", () => {
  it("translates the tightest cap back into starting units", () => {
    // 1 laurel -> 100 karma, but only 5 laurels a day through that
    // edge; 100 karma -> 1 item capped at 300 karma a day (= 3
    // laurels' worth). The karma cap binds: 3 laurels a day.
    const laurel = bestConversionPath(
      [
        edge({
          id: "laurel-karma",
          from: currencyNodeId("laurel"),
          to: currencyNodeId("karma"),
          outputAmount: rational(100n),
          cap: { maxInputAmount: rational(5n), period: "day" },
        }),
        edge({
          id: "karma-item",
          from: currencyNodeId("karma"),
          to: itemNodeId(42),
          inputAmount: rational(100n),
          kind: "vendor",
          cap: { maxInputAmount: rational(300n), period: "day" },
        }),
        edge({
          id: "item-gold",
          from: itemNodeId(42),
          to: GOLD_NODE_ID,
          outputAmount: rational(250n),
          kind: "trading-post",
        }),
      ],
      currencyNodeId("laurel"),
    );
    expect(laurel.hasKnownCap).toBe(true);
    expect(laurel.limitingCap).toMatchObject({
      maxStartUnits: rational(3n),
      period: "day",
      edgeId: "karma-item",
    });
  });

  it("does not combine caps from different periods into one number", () => {
    const path = bestConversionPath(
      [
        edge({
          id: "daily",
          from: currencyNodeId("laurel"),
          to: currencyNodeId("karma"),
          cap: { maxInputAmount: rational(5n), period: "day" },
        }),
        edge({
          id: "weekly",
          from: currencyNodeId("karma"),
          to: GOLD_NODE_ID,
          outputAmount: rational(10n),
          cap: { maxInputAmount: rational(20n), period: "week" },
        }),
      ],
      currencyNodeId("laurel"),
    );
    expect(path.hasKnownCap).toBe(true);
    expect(path.limitingCap).toBeNull();
    // The individual caps still ride along on their steps.
    expect(path.steps[0]!.edge.cap?.period).toBe("day");
    expect(path.steps[1]!.edge.cap?.period).toBe("week");
  });

  it("no known cap reads as unknown, not unlimited", () => {
    const path = bestConversionPath(
      [
        edge({
          id: "plain",
          from: currencyNodeId("karma"),
          to: GOLD_NODE_ID,
          outputAmount: rational(3n),
        }),
      ],
      currencyNodeId("karma"),
    );
    expect(path.hasKnownCap).toBe(false);
    expect(path.limitingCap).toBeNull();
  });
});

describe("trading post and merchant edges", () => {
  it("TP edge lists undercut by 1c and nets both fees exactly", () => {
    // Lowest sell listing 500c -> list at 499c; fees ceil(5%) = 25c
    // and ceil(10%) = 50c; net 424c. Same numbers as the spread tool.
    const quote = { buyPrice: 400n, sellPrice: 500n };
    const sale = tradingPostSaleEdge(19683, quote)!;
    expect(sale.outputAmount).toEqual(rational(424n));
    expect(conversionRate(sale)).toEqual(rational(424n));
    expect(tradingPostNetCopper(quote)).toEqual({
      listPrice: 499n,
      netCopper: 424n,
    });
  });

  it("TP edge is null without a sell listing", () => {
    expect(tradingPostSaleEdge(1, undefined)).toBeNull();
    expect(tradingPostSaleEdge(1, { buyPrice: 100n })).toBeNull();
    expect(tradingPostSaleEdge(1, { sellPrice: 0n })).toBeNull();
    expect(tradingPostNetCopper(undefined)).toBeNull();
  });

  it("merchant edge needs a positive vendor value", () => {
    expect(merchantSaleEdge(1, 8)?.outputAmount).toEqual(rational(8n));
    expect(merchantSaleEdge(1, 0)).toBeNull();
    expect(merchantSaleEdge(1, -5)).toBeNull();
    expect(merchantSaleEdge(1, 1.5)).toBeNull();
  });

  it("the graph prefers whichever exit actually pays more", () => {
    // Vendor value 500c beats the 424c TP net for this item.
    const item = bestConversionPath(
      [
        tradingPostSaleEdge(19683, { sellPrice: 500n })!,
        merchantSaleEdge(19683, 500)!,
      ],
      itemNodeId(19683),
    );
    expect(item.valuePerUnit).toEqual(rational(500n));
    expect(item.steps[0]!.edge.kind).toBe("merchant");
  });
});
