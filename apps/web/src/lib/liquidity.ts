/** Order-book liquidity: supply = sell-listing quantity, demand = buy-order quantity. */
export interface Liquidity {
  supply: number | null;
  demand: number | null;
  /** supply / demand; null when either side missing or demand is 0. */
  ratio: number | null;
  thin: boolean;
  label: "Thin" | "Low" | "Healthy" | "Unknown";
}

export function liquidity(
  supply: number | null,
  demand: number | null,
): Liquidity {
  const ratio =
    supply !== null && demand !== null && demand > 0 ? supply / demand : null;
  if (supply === null || demand === null)
    return { supply, demand, ratio, thin: false, label: "Unknown" };
  const thinner = Math.min(supply, demand);
  if (thinner < 10) return { supply, demand, ratio, thin: true, label: "Thin" };
  if (thinner < 100)
    return { supply, demand, ratio, thin: false, label: "Low" };
  return { supply, demand, ratio, thin: false, label: "Healthy" };
}

export function formatRatio(ratio: number | null): string {
  if (ratio === null) return "—";
  if (ratio >= 100) return `${Math.round(ratio)}:1`;
  if (ratio >= 10) return `${ratio.toFixed(1)}:1`;
  return `${ratio.toFixed(2)}:1`;
}

export function formatRate(value: number | null): string {
  if (value === null) return "—";
  if (value >= 100) return Math.round(value).toLocaleString("en-US");
  if (value >= 10) return value.toFixed(1);
  if (value > 0) return value.toFixed(2);
  return "0";
}
