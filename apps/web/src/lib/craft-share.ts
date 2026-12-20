import type { CraftTargetInput } from "@/lib/tool-types";

/**
 * Shareable craft-list URL state: `?list=19683x2,19699x10`.
 * Item ids + quantities only — no account data, no secrets — so the
 * link is safe to share. Decoding is bounded and total: malformed
 * entries are dropped, duplicates merge, caps mirror the API.
 */

export const MAX_SHARE_TARGETS = 25;
export const MAX_SHARE_QUANTITY = 10_000;

export function encodeCraftList(targets: CraftTargetInput[]): string {
  return targets
    .slice(0, MAX_SHARE_TARGETS)
    .map(
      (target) =>
        `${target.itemId}x${Math.min(Math.max(1, Math.floor(target.quantity)), MAX_SHARE_QUANTITY)}`,
    )
    .join(",");
}

export function decodeCraftList(
  value: string | null | undefined,
): CraftTargetInput[] {
  if (!value) return [];
  const merged = new Map<number, number>();
  for (const part of value.split(",")) {
    const match = /^(\d{1,10})x(\d{1,6})$/.exec(part.trim());
    if (!match) continue;
    const itemId = Number(match[1]);
    const quantity = Number(match[2]);
    if (!Number.isSafeInteger(itemId) || itemId <= 0) continue;
    if (!Number.isSafeInteger(quantity) || quantity <= 0) continue;
    merged.set(
      itemId,
      Math.min((merged.get(itemId) ?? 0) + quantity, MAX_SHARE_QUANTITY),
    );
    if (merged.size >= MAX_SHARE_TARGETS) break;
  }
  return [...merged.entries()].map(([itemId, quantity]) => ({
    itemId,
    quantity,
  }));
}
