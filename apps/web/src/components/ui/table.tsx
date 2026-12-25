import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import Link from "next/link";
import type {
  HTMLAttributes,
  MouseEventHandler,
  ReactNode,
  TableHTMLAttributes,
  TdHTMLAttributes,
  ThHTMLAttributes,
} from "react";

import { Button } from "@/components/ui/button";
import { TableScroll } from "@/components/ui/table-scroll";
import { formatCount } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Shared table surface: card background on the table itself, so every
 * table looks the same whether it sits in a Card or a plain bordered
 * div, and pinned (sticky) cells with bg-card match the row exactly
 * instead of showing a lighter seam.
 */
/** One font size for every table, including grid-based ones (Items). */
export const tableTextClassName = "text-sm";

export function Table({
  className,
  ...props
}: TableHTMLAttributes<HTMLTableElement>) {
  return (
    <TableScroll>
      <table
        className={cn(
          `w-full border-separate border-spacing-0 bg-card caption-bottom ${tableTextClassName}`,
          className,
        )}
        {...props}
      />
    </TableScroll>
  );
}

export function TableHeader({
  className,
  ...props
}: HTMLAttributes<HTMLTableSectionElement>) {
  // Not sticky on mobile: the th cells stick on their own, and sticky
  // on both thead and th stacks their offsets.
  return (
    <thead className={cn("sm:sticky sm:top-0 sm:z-20", className)} {...props} />
  );
}

export function TableBody({
  className,
  ...props
}: HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <tbody
      className={cn("[&_tr:last-child>td]:border-b-0", className)}
      {...props}
    />
  );
}

export function TableRow({
  className,
  ...props
}: HTMLAttributes<HTMLTableRowElement>) {
  return (
    <tr
      // No hover transition on mobile: it repaints rows during touch
      // scroll and contributes to iOS ghosting on long tables. Row
      // separators live on the cells, not the tr: with border-separate
      // a tr border is covered by sticky cells' solid backgrounds.
      className={cn("sm:transition-colors sm:hover:bg-muted/50", className)}
      {...props}
    />
  );
}

export function TableHead({
  className,
  ...props
}: ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      className={cn(
        // Solid bg, clipped to the padding box: transform-gpu on a
        // sticky table cell makes iOS Safari repaint it at stale
        // offsets during sideways scroll. Wide tables opt out of the
        // top offset in globals.css (see data-table-fits). The header
        // separator is a real border, not an inset shadow: pinned
        // columns add their own edge shadow, which replaced the inset
        // one and left sticky headers with no line under them.
        "sticky top-[var(--site-header-height)] z-20 h-10 whitespace-nowrap border-b bg-card bg-clip-padding px-2 text-left align-middle font-medium text-muted-foreground sm:top-0 sm:h-9 sm:px-3",
        className,
      )}
      {...props}
    />
  );
}

/**
 * Pinned first column: sticks to the left while the rest scrolls
 * sideways. The width cap (half the viewport on phones) lives in
 * globals.css keyed on data-table-fits: it only applies when the
 * table actually scrolls horizontally. A table that fits keeps its
 * first column uncapped so names use the spare width instead of
 * truncating next to half-empty data columns. Pass a cap class to
 * override per table; add pinned-narrow for deliberately narrow
 * pinned columns (e.g. a rank number).
 */
export function pinnedFirstCellClassName(capClassName = "") {
  return cn(
    "pinned-first sticky left-0 z-10 bg-card bg-clip-padding shadow-[6px_0_6px_-6px_rgba(0,0,0,0.18)]",
    capClassName,
  );
}

/** Header counterpart: above the pinned cells, below the site header. */
export function pinnedFirstHeadClassName(capClassName = "") {
  return cn(
    "pinned-first left-0 z-30 bg-clip-padding shadow-[6px_0_6px_-6px_rgba(0,0,0,0.18)]",
    capClassName,
  );
}

export function TableCell({
  className,
  ...props
}: TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td
      className={cn("border-b px-2 py-2 align-middle sm:px-3", className)}
      {...props}
    />
  );
}

/**
 * Card wrapper for a table. min-w-0/max-w-full let it shrink below the
 * table's min-content width so the table scrolls inside the card on a
 * phone instead of pushing the card off-screen; overflow-clip keeps
 * the rounded corners without becoming a scroll container (which
 * would break the sticky header, see TableScroll).
 */
export function TableCard({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "min-w-0 max-w-full overflow-clip rounded-xl border",
        className,
      )}
      {...props}
    />
  );
}

/** Build a page href preserving the current filter params. */
export function pageHref(
  basePath: string,
  params: Record<string, string | undefined>,
  page: number,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, value);
  }
  if (page > 1) search.set("page", String(page));
  else search.delete("page");
  const query = search.toString();
  return query ? `${basePath}?${query}` : basePath;
}

/**
 * Pagination is opt-in per table: pass a config to DataTable (or
 * TablePagination directly for non-table lists), or omit it / set
 * enabled: false for none. Server mode links to hrefForPage(page),
 * defaulting to pageHref(basePath, params, page); client mode calls
 * onPageChange instead. status overrides the "N nouns · page X of Y"
 * line when a page words it differently.
 */
export type TablePaginationConfig = {
  enabled?: boolean | undefined;
  mode?: "server" | "client" | undefined;
  page: number;
  total: number;
  pageSize: number;
  noun?: string | undefined;
  basePath?: string | undefined;
  params?: Record<string, string | undefined>;
  hrefForPage?: ((page: number) => string) | undefined;
  onPageChange?: ((page: number) => void) | undefined;
  status?: ReactNode | false | undefined;
  ariaLabel?: string | undefined;
};

export function TablePagination({
  config,
}: {
  config: TablePaginationConfig | false | undefined;
}) {
  if (!config || config.enabled === false) return null;
  const {
    mode = "server",
    page,
    total,
    pageSize,
    noun = "result",
    basePath = "",
    params = {},
    hrefForPage,
    onPageChange,
    status,
    ariaLabel,
  } = config;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const href = (target: number) =>
    hrefForPage ? hrefForPage(target) : pageHref(basePath, params, target);
  const control = (target: number, label: string) =>
    mode === "client" ? (
      <Button
        variant="outline"
        size="sm"
        onClick={() => onPageChange?.(target)}
      >
        {label}
      </Button>
    ) : (
      <Button asChild variant="outline" size="sm">
        <Link href={href(target)}>{label}</Link>
      </Button>
    );
  return (
    <div className="flex flex-col gap-2">
      {status !== false && (
        <p className="text-sm text-muted-foreground" role="status">
          {status ?? (
            <>
              {formatCount(total)} {noun}
              {total === 1 ? "" : "s"} · page {page} of{" "}
              {formatCount(totalPages)}
            </>
          )}
        </p>
      )}
      {totalPages > 1 && (
        <nav
          aria-label={ariaLabel ?? `${noun} pages`}
          className="flex items-center justify-between gap-2"
        >
          {page > 1 ? control(page - 1, "← Previous") : <span />}
          {page < totalPages ? control(page + 1, "Next →") : <span />}
        </nav>
      )}
    </div>
  );
}

/**
 * Table in its card, with optional pagination below the card. Tables
 * without pagination use TableCard + Table directly.
 */
export function DataTable({
  pagination,
  cardClassName,
  className,
  children,
  ...props
}: TableHTMLAttributes<HTMLTableElement> & {
  pagination?: TablePaginationConfig | false | undefined;
  cardClassName?: string | undefined;
}) {
  return (
    <>
      <TableCard className={cardClassName}>
        <Table className={className} {...props}>
          {children}
        </Table>
      </TableCard>
      <TablePagination config={pagination} />
    </>
  );
}

export type SortDirection = "asc" | "desc" | false;

/**
 * Sortable column header: the whole header is the toggle button, with
 * aria-sort on the cell. sortable: false renders a plain header, so a
 * table can mix both through one config-driven map.
 */
export function SortableTableHead({
  children,
  sorted = false,
  onToggle,
  align = "left",
  sortable = true,
  className,
  buttonClassName,
}: {
  children: ReactNode;
  sorted?: SortDirection | undefined;
  onToggle?: MouseEventHandler<HTMLButtonElement> | undefined;
  align?: "left" | "right" | undefined;
  sortable?: boolean | undefined;
  className?: string | undefined;
  buttonClassName?: string | undefined;
}) {
  if (!sortable) {
    return (
      <TableHead className={cn(align === "right" && "text-right", className)}>
        {children}
      </TableHead>
    );
  }
  return (
    <TableHead
      aria-sort={
        sorted === "asc"
          ? "ascending"
          : sorted === "desc"
            ? "descending"
            : undefined
      }
      className={cn(align === "right" && "text-right", className)}
    >
      <button
        type="button"
        onClick={onToggle}
        className={cn(
          "inline-flex min-h-10 items-center gap-1 whitespace-nowrap hover:text-foreground sm:min-h-0",
          align === "right" && "flex-row-reverse",
          buttonClassName,
        )}
      >
        {children}
        {sorted === "asc" ? (
          <ArrowUp className="size-3" aria-hidden />
        ) : sorted === "desc" ? (
          <ArrowDown className="size-3" aria-hidden />
        ) : (
          <ArrowUpDown className="size-3 opacity-40" aria-hidden />
        )}
      </button>
    </TableHead>
  );
}
