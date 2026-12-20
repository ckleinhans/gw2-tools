import { EmptyState } from "@/components/empty-state";
import { FreshnessLine } from "@/components/freshness";
import { RankingsTable } from "@/components/rankings-table";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { UNAVAILABLE_FRESHNESS } from "@/lib/types";
import { getDb } from "@/server/db";
import { getFreshness, getRankings } from "@/server/queries";
import { safe } from "@/server/safe";

// Anonymous page: ISR-cached, refreshed on the price/compute cadence.
export const revalidate = 60;

const METRIC_LABELS: Record<string, string> = {
  "craft-profit": "Profit",
  "craft-roi": "ROI",
  "spread-profit": "Profit",
  "spread-roi": "ROI",
  "delta-up": "Change",
  "delta-down": "Change",
  "salvage-profit": "Profit",
  "container-profit": "Profit",
  "forge-profit": "Profit",
};

export default async function HomePage() {
  const db = getDb();
  const [categories, freshness] = await Promise.all([
    safe("rankings", () => getRankings(db), []),
    safe("freshness", () => getFreshness(db), UNAVAILABLE_FRESHNESS),
  ]);
  const hasAnyRows = categories.some((category) => category.rows.length > 0);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold tracking-tight">
          Guild Wars 2 profit rankings
        </h1>
        <p className="max-w-2xl text-muted-foreground">
          Crafting, trading-post spread, price movement, salvage, container, and
          Mystic Forge opportunities, recomputed from live trading-post prices
          on every price cycle. Unofficial fan tools — not affiliated with
          ArenaNet.
        </p>
        <FreshnessLine freshness={freshness} />
      </div>

      {!hasAnyRows ? (
        <EmptyState title="No rankings yet">
          {freshness.status === "unavailable"
            ? "The database is not reachable right now. Rankings will appear here once data is available."
            : "Rankings appear here after the first ingestion and compute cycle populate the database."}
        </EmptyState>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {categories.map((category) => (
            <Card key={category.category} className="overflow-hidden">
              <CardHeader>
                <CardTitle>{category.title}</CardTitle>
                <CardDescription>{category.description}</CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                <RankingsTable
                  rows={category.rows}
                  metricKind={category.metricKind}
                  metricLabel={METRIC_LABELS[category.category] ?? "Metric"}
                />
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
