import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PrecursorSimulator } from "@/components/precursor-simulator";

describe("PrecursorSimulator", () => {
  it("renders inputs, exact results, and simulated chases by default", () => {
    const html = renderToString(<PrecursorSimulator />);
    expect(html).toContain("Forge cost (gold)");
    expect(html).toContain("Precursor value (gold)");
    expect(html).toContain("Precursor chance % / forge");
    expect(html).toContain("Planned forges");
    expect(html).toContain("Bankroll (gold)");
    expect(html).toContain("The math, exactly");
    expect(html).toContain("How long a chase can run");
    expect(html).toContain("Bankroll risk");
    expect(html).toContain("Simulated chases");
    // Default example: 63.2% chance of at least one in 120 forges at
    // the 0.83% player-research estimate.
    expect(html).toContain("63.2%");
    expect(html).toContain("0.83% is a player-research estimate");
  });

  it("warns that expected value is not a guarantee", () => {
    const html = renderToString(<PrecursorSimulator />);
    expect(html).toContain("not a promise about your next session");
    expect(html).toContain("Variance here is brutal");
    expect(html).toContain("older community estimates were closer to");
    expect(html).toContain("ArenaNet publishes neither number");
  });
});
