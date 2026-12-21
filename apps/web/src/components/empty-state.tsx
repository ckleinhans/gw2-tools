import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export function EmptyState({
  title,
  children,
  className,
}: {
  title: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-1 rounded-xl border border-dashed px-4 py-8 text-center",
        className,
      )}
    >
      <p className="font-medium">{title}</p>
      {children && (
        <div className="max-w-md text-sm text-muted-foreground">{children}</div>
      )}
    </div>
  );
}

export type EmptyReason = "unavailable" | "no-data" | "no-match";

/**
 * Why a tool table is empty. Freshness alone only knows whether the
 * item catalog loaded, so pages used to tell people to widen their
 * filters when the real reason was that this tool's dataset (wiki
 * drops, forge recipes, prices, computed costs) had not landed yet.
 * datasetEmpty comes from the query itself: no rows exist before
 * filters are applied.
 */
export function emptyReason({
  freshnessStatus,
  datasetEmpty,
}: {
  freshnessStatus: string;
  datasetEmpty?: boolean | undefined;
}): EmptyReason {
  if (freshnessStatus === "unavailable") return "unavailable";
  if (datasetEmpty || freshnessStatus === "empty") return "no-data";
  return "no-match";
}

/**
 * Shared empty state for tool tables: unavailable, dataset-not-loaded
 * (say what fills it), or filters-matched-nothing (say what to
 * change). Never a bare empty table.
 */
export function ToolEmptyState({
  freshnessStatus,
  datasetEmpty,
  noDataTitle,
  noDataMessage,
  noMatchTitle,
  noMatchMessage,
}: {
  freshnessStatus: string;
  datasetEmpty?: boolean | undefined;
  noDataTitle: string;
  noDataMessage: ReactNode;
  noMatchTitle: string;
  noMatchMessage: ReactNode;
}) {
  const reason = emptyReason({ freshnessStatus, datasetEmpty });
  if (reason === "unavailable") {
    return (
      <EmptyState title="Data unavailable">
        Can&apos;t reach the database right now. Try again in a bit.
      </EmptyState>
    );
  }
  return reason === "no-data" ? (
    <EmptyState title={noDataTitle}>{noDataMessage}</EmptyState>
  ) : (
    <EmptyState title={noMatchTitle}>{noMatchMessage}</EmptyState>
  );
}

/**
 * Attribution for wiki-sourced data (forge/vendor/container/salvage),
 * shown wherever such rows render. GW2 Wiki content is GFDL-licensed.
 */
export function WikiAttribution({ className }: { className?: string }) {
  return (
    <p className={cn("text-xs text-muted-foreground", className)}>
      Some data on this page comes from the{" "}
      <a
        href="https://wiki.guildwars2.com/"
        className="underline underline-offset-2 hover:text-foreground"
        rel="noopener noreferrer"
        target="_blank"
      >
        Guild Wars 2 Wiki
      </a>{" "}
      and is available under the{" "}
      <a
        href="https://www.gnu.org/licenses/fdl-1.3.html"
        className="underline underline-offset-2 hover:text-foreground"
        rel="noopener noreferrer"
        target="_blank"
      >
        GNU Free Documentation License
      </a>
      .
    </p>
  );
}
