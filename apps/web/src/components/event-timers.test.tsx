import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { EventTimers } from "@/components/event-timers";

describe("EventTimers first render", () => {
  it("renders the covered events without times, so hydration matches", () => {
    // Effects do not run during server rendering, so this is exactly
    // what the browser first paints: names and categories, but no
    // countdown that would differ between server and client clocks.
    const html = renderToString(<EventTimers />);
    expect(html).toContain("Tequatl the Sunless");
    expect(html).toContain("Octovine (Battle in Tarir)");
    expect(html).toContain("Heart of Thorns");
    expect(html).toContain("Loading countdowns in your local time");
    expect(html).not.toContain("On now");
  });
});
