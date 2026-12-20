import { create } from "zustand";
import { persist } from "zustand/middleware";

/**
 * Craft list state, persisted to localStorage (item ids, names,
 * quantities, price mode — no secrets, nothing server-side). The
 * shopping list itself is never persisted; it is recomputed against
 * current prices via POST /api/craft.
 */

export interface CraftEntry {
  itemId: number;
  name: string;
  icon: string | null;
  rarity: string | null;
  quantity: number;
}

export type CraftPriceMode = "buy-order" | "instant-buy";

interface CraftState {
  entries: CraftEntry[];
  priceMode: CraftPriceMode;
  add: (entry: Omit<CraftEntry, "quantity">, quantity?: number) => void;
  remove: (itemId: number) => void;
  setQuantity: (itemId: number, quantity: number) => void;
  setEntries: (entries: CraftEntry[]) => void;
  setPriceMode: (priceMode: CraftPriceMode) => void;
  clear: () => void;
}

const MAX_ENTRIES = 25;
const MAX_QUANTITY = 10_000;

function clampQuantity(quantity: number): number {
  if (!Number.isFinite(quantity)) return 1;
  return Math.min(Math.max(1, Math.floor(quantity)), MAX_QUANTITY);
}

export const useCraftStore = create<CraftState>()(
  persist(
    (set) => ({
      entries: [],
      priceMode: "buy-order",
      add: (entry, quantity = 1) =>
        set((state) => {
          const existing = state.entries.find(
            (candidate) => candidate.itemId === entry.itemId,
          );
          if (existing) {
            return {
              entries: state.entries.map((candidate) =>
                candidate.itemId === entry.itemId
                  ? {
                      ...candidate,
                      ...entry,
                      quantity: clampQuantity(candidate.quantity + quantity),
                    }
                  : candidate,
              ),
            };
          }
          if (state.entries.length >= MAX_ENTRIES) return state;
          return {
            entries: [
              ...state.entries,
              { ...entry, quantity: clampQuantity(quantity) },
            ],
          };
        }),
      remove: (itemId) =>
        set((state) => ({
          entries: state.entries.filter((entry) => entry.itemId !== itemId),
        })),
      setQuantity: (itemId, quantity) =>
        set((state) => ({
          entries: state.entries.map((entry) =>
            entry.itemId === itemId
              ? { ...entry, quantity: clampQuantity(quantity) }
              : entry,
          ),
        })),
      setEntries: (entries) =>
        set({
          entries: entries.slice(0, MAX_ENTRIES).map((entry) => ({
            ...entry,
            quantity: clampQuantity(entry.quantity),
          })),
        }),
      setPriceMode: (priceMode) => set({ priceMode }),
      clear: () => set({ entries: [] }),
    }),
    {
      name: "gw2-tools-craft-list",
      version: 1,
      partialize: (state) => ({
        entries: state.entries,
        priceMode: state.priceMode,
      }),
    },
  ),
);
