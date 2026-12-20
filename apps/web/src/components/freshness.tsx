import { AlertTriangle, Clock } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { formatAge, formatDateTime, provisionalLabel } from "@/lib/format";
import type { Freshness } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * Data-as-of indicator shown on every page. Prices refresh on a
 * ~10 minute cycle and compute materializes after each cycle, so
 * ages beyond that are worth flagging rather than hiding.
 */
export function FreshnessLine({
  freshness,
  className,
}: {
  freshness: Freshness;
  className?: string;
}) {
  if (freshness.status === "unavailable") {
    return (
      <p
        className={cn(
          "flex items-center gap-1.5 text-sm text-muted-foreground",
          className,
        )}
      >
        <AlertTriangle className="size-4" aria-hidden />
        Data unavailable — the database is not reachable right now.
      </p>
    );
  }
  if (freshness.status === "empty") {
    return (
      <p
        className={cn(
          "flex items-center gap-1.5 text-sm text-muted-foreground",
          className,
        )}
      >
        <Clock className="size-4" aria-hidden />
        No data yet — ingestion has not populated the database.
      </p>
    );
  }
  return (
    <p
      className={cn(
        "flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground",
        className,
      )}
    >
      <Clock className="size-4" aria-hidden />
      <span>
        Prices as of{" "}
        <time
          dateTime={freshness.priceAsOf ?? undefined}
          title={formatDateTime(freshness.priceAsOf)}
        >
          {formatAge(freshness.priceAsOf)}
        </time>
        {freshness.computedAt && (
          <>
            {" · "}computed{" "}
            <time
              dateTime={freshness.computedAt}
              title={formatDateTime(freshness.computedAt)}
            >
              {formatAge(freshness.computedAt)}
            </time>
          </>
        )}
      </span>
      {freshness.provisional && (
        <Badge
          variant="warning"
          title={freshness.provisionalReasons
            .map(provisionalLabel)
            .join("; ")}
        >
          <AlertTriangle className="size-3" aria-hidden />
          Provisional
          {freshness.provisionalReasons.length > 0 &&
            `: ${freshness.provisionalReasons.map(provisionalLabel).join(", ")}`}
        </Badge>
      )}
    </p>
  );
}
