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

const CATEGORY_LINKS: Record<string, { href: string; label: string }> = {
  "craft-profit": { href: "/recipes", label: "See all crafting profits" },
  "craft-roi": { href: "/recipes", label: "See all crafting ROI" },
  "spread-profit": { href: "/spread", label: "See all spreads" },
  "spread-roi": { href: "/spread", label: "See all spreads" },
  "delta-up": { href: "/delta", label: "See all price moves" },
  "delta-down": { href: "/delta", label: "See all price moves" },
  "salvage-profit": { href: "/salvage", label: "See all salvage profits" },
  "container-profit": { href: "/bags", label: "See all bag profits" },
  "forge-profit": { href: "/forge", label: "See all forge profits" },
};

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
    <div className="flex min-w-0 max-w-full flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold tracking-tight">
          Guild Wars 2 profit rankings
        </h1>
        <p className="w-full text-muted-foreground">
          Top money-making options by category, updated as trading post prices
          change.
        </p>
        <FreshnessLine freshness={freshness} />
      </div>

      {!hasAnyRows ? (
        <EmptyState title="No rankings yet">
          {freshness.status === "unavailable"
            ? "Can't reach the database right now. Try again in a bit."
            : "Nothing here yet. Rankings show up once the first batch of prices has been loaded and crunched."}
        </EmptyState>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[repeat(2,minmax(0,1fr))]">
          {categories.map((category) => (
            <Card
              key={category.category}
              className="min-w-0 max-w-full overflow-clip"
            >
              <CardHeader>
                <CardTitle>{category.title}</CardTitle>
                <CardDescription>{category.description}</CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                <RankingsTable
                  rows={category.rows}
                  metricKind={category.metricKind}
                  metricLabel={METRIC_LABELS[category.category] ?? "Metric"}
                  href={CATEGORY_LINKS[category.category]?.href}
                  hrefLabel={CATEGORY_LINKS[category.category]?.label}
                />
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
