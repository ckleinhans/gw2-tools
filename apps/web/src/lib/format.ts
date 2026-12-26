import { formatCopper, splitCopper } from "@gw2-tools/core";

/**
 * Display formatting. Money is integer copper everywhere; these helpers
 * are the presentation boundary (gold/silver/copper split from core).
 */

export interface MoneyParts {
  negative: boolean;
  gold: number;
  silver: number;
  copper: number;
  /** Plain-text form, e.g. "1g 02s 03c" — for aria labels and titles. */
  text: string;
}

export function moneyParts(copper: number): MoneyParts {
  const parts = splitCopper(BigInt(Math.trunc(copper)));
  return {
    negative: parts.negative,
    gold: Number(parts.gold),
    silver: Number(parts.silver),
    copper: Number(parts.copper),
    text: formatCopper(BigInt(Math.trunc(copper))),
  };
}

export function formatMoney(copper: number | null | undefined): string {
  if (copper === null || copper === undefined) return "—";
  return moneyParts(copper).text;
}

/** Fraction (0.25) -> "+25.0%". Used for ROI metrics. */
export function formatFractionPercent(fraction: number | null): string {
  if (fraction === null || !Number.isFinite(fraction)) return "—";
  const pct = fraction * 100;
  return `${pct > 0 ? "+" : ""}${pct.toFixed(1)}%`;
}

/** Percent value (25 means 25%) -> "+25.0%". Delta tool DTO only;
 * front-page ranking delta metrics are fractions (formatFractionPercent). */
export function formatPercent(percent: number | null): string {
  if (percent === null || !Number.isFinite(percent)) return "—";
  return `${percent > 0 ? "+" : ""}${percent.toFixed(1)}%`;
}

export function formatCount(value: number | string | null | undefined): string {
  if (value === null || value === undefined) return "—";
  // int8 columns arrive from node-postgres as strings; a string's
  // toLocaleString is a no-op, which dropped thousand separators.
  const numeric = typeof value === "string" ? Number(value) : value;
  return Number.isFinite(numeric) ? numeric.toLocaleString("en-US") : "—";
}

/** "just now", "12m ago", "3h ago", "5d ago" — data-age display. */
export function formatAge(iso: string | null, now = new Date()): string {
  if (!iso) return "unknown";
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "unknown";
  const seconds = Math.max(0, Math.floor((now.getTime() - then) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return "unknown";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "unknown";
  return date.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

/** Clean item URL: /items/12345-iron-ore (id is authoritative). */
export function itemHref(id: number, name?: string | null): string {
  if (!name) return `/items/${id}`;
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return slug ? `/items/${id}-${slug}` : `/items/${id}`;
}

/** Parse the leading id from an /items/[id] segment ("12345-iron-ore"). */
export function parseItemSegment(segment: string): number | null {
  const match = /^(\d{1,10})(?:-.*)?$/.exec(segment);
  if (!match?.[1]) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** Human label for a provisional reason code from compute metadata. */
export function provisionalLabel(reason: string): string {
  switch (reason) {
    case "empty-catalog":
      return "item catalog is empty";
    case "no-prices":
      return "no prices ingested yet";
    case "database-unavailable":
      return "database unavailable";
    case "compute-not-run":
      return "compute has not run yet";
    case "prices-stale":
      return "prices are stale";
    case "price-cycle-incomplete":
      return "first full price cycle has not completed";
    case "exchange-missing":
      return "gem exchange quote missing";
    case "exchange-stale":
      return "gem exchange quote is stale";
    default:
      return reason.replace(/-/g, " ");
  }
}
