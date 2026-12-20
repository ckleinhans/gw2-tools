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
        <div className="max-w-md text-sm text-muted-foreground">
          {children}
        </div>
      )}
    </div>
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
