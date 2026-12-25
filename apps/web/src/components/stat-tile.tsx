import type { ReactNode } from "react";

import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * Label/value tile. Default is the compact dl tile used by the craft
 * and precursor tools; `card` is the larger item-detail tile with an
 * uppercase label and optional sub-line. Use inside StatTileGrid so
 * the dl/dt/dd semantics stay valid.
 */
export function StatTile({
  label,
  children,
  sub,
  variant = "default",
  className,
}: {
  label: string;
  children: ReactNode;
  sub?: string | undefined;
  variant?: "default" | "card";
  className?: string;
}) {
  if (variant === "card") {
    return (
      <Card className={className}>
        <CardContent className="pt-4">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {label}
          </p>
          <p className="mt-1 text-lg font-semibold tabular-nums">{children}</p>
          {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
        </CardContent>
      </Card>
    );
  }
  return (
    <div className={cn("rounded-xl border px-3 py-2", className)}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 font-medium tabular-nums">
        {children}
        {sub && (
          <span className="block text-xs font-normal text-muted-foreground">
            {sub}
          </span>
        )}
      </dd>
    </div>
  );
}

/** Grid for StatTiles; `as="div"` when the tiles are the card variant. */
export function StatTileGrid({
  children,
  className,
  as = "dl",
}: {
  children: ReactNode;
  className?: string;
  as?: "dl" | "div";
}) {
  const Tag = as;
  return <Tag className={cn("grid gap-3", className)}>{children}</Tag>;
}
