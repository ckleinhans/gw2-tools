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
import { TableScroll, type TableVariant } from "@/components/ui/table-scroll";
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

export type { TableVariant };

/**
 * variant="page" for a page's one main table: no card, a
 * full-screen scroll region with a real sticky header row.
 * Default "card" for tables among other content: plain sideways
 * scroll, no sticky header.
 */
export function Table({
  className,
  variant,
  ...props
}: TableHTMLAttributes<HTMLTableElement> & {
  variant?: TableVariant | undefined;
}) {
  return (
    <TableScroll variant={variant}>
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
  // th cells stick on their own; sticky on both thead and th stacks
  // their offsets and the header drifts.
  return <thead className={className} {...props} />;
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

/**
 * Sticky column config: declare pinning in table config, not styling
 * classes per implementation. `sticky` pins the first column;
 * offset pins a second column after a narrow first (rank + item);
 * narrow exempts the column from the 50vw cap; width fixes its size.
 * The cap itself lives in globals.css keyed on data-table-fits, so
 * it only applies when the table actually scrolls horizontally.
 */
export type StickyColumnConfig = {
  offset?: string;
  narrow?: boolean;
  width?: string;
};

/** Name/list column sizing: minimums keep names readable under auto
 * layout; globals.css caps them only on horizontally scrolling
 * tables. Fixed-layout tables use truncate instead. */
export type TableColumnKind = "name" | "list" | "truncate";

function stickyColumnProps(
  sticky: boolean | StickyColumnConfig | undefined,
  column: TableColumnKind | undefined,
  head: boolean,
) {
  const config = sticky === true ? {} : sticky || undefined;
  return {
    className: cn(
      column === "name" && "table-name-cell min-w-40 sm:min-w-56",
      column === "list" && "table-list-cell min-w-36 sm:min-w-48",
      column === "truncate" && "max-w-0",
      config &&
        (config.offset
          ? "pinned-second sticky bg-card bg-clip-padding shadow-[6px_0_6px_-6px_rgba(0,0,0,0.18)]"
          : "pinned-first sticky bg-card bg-clip-padding shadow-[6px_0_6px_-6px_rgba(0,0,0,0.18)]"),
      config?.narrow && "pinned-narrow",
      config && (head ? "z-30" : "z-10"),
    ),
    style: config
      ? { left: config.offset ?? 0, width: config.width }
      : undefined,
  };
}

type StickyProps = {
  sticky?: boolean | StickyColumnConfig | undefined;
  column?: TableColumnKind | undefined;
  align?: "left" | "right" | undefined;
};

export function TableHead({
  className,
  sticky,
  column,
  align,
  style,
  ...props
}: ThHTMLAttributes<HTMLTableCellElement> & StickyProps) {
  const stickyProps = stickyColumnProps(sticky, column, true);
  return (
    <th
      style={{ ...stickyProps.style, ...style }}
      className={cn(
        // Solid bg, clipped to the padding box: transform-gpu on a
        // sticky table cell makes iOS Safari repaint it at stale
        // offsets during sideways scroll. Only page-variant headers
        // stick (globals.css, top of their scroll region); card
        // headers scroll away, pinned columns aside. The separator
        // is a real border, not an inset shadow: pinned columns add
        // their own edge shadow, which replaced the inset one and
        // left sticky headers with no line under them.
        "z-20 h-10 whitespace-nowrap border-b bg-card bg-clip-padding px-2 text-left align-middle font-medium text-muted-foreground sm:h-9 sm:px-3",
        stickyProps.className,
        align === "right" && "text-right",
        className,
      )}
      {...props}
    />
  );
}

export function TableCell({
  className,
  sticky,
  column,
  align,
  style,
  ...props
}: TdHTMLAttributes<HTMLTableCellElement> & StickyProps) {
  const stickyProps = stickyColumnProps(sticky, column, false);
  return (
    <td
      style={{ ...stickyProps.style, ...style }}
      className={cn(
        "border-b px-2 py-2 align-middle sm:px-3",
        stickyProps.className,
        align === "right" && "text-right",
        className,
      )}
      {...props}
    />
  );
}

/**
 * Card wrapper for a table. min-w-0/max-w-full let it shrink below the
 * table's min-content width so the table scrolls inside the card on a
 * phone instead of pushing the card off-screen; overflow-clip keeps
 * the rounded corners without becoming a scroll container.
 */
export function TableCard({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "table-card min-w-0 max-w-full overflow-clip rounded-xl border",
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
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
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
          className="ml-auto flex items-center gap-2"
        >
          {page > 1 ? control(page - 1, "← Previous") : <span />}
          {page < totalPages ? control(page + 1, "Next →") : <span />}
        </nav>
      )}
    </div>
  );
}

/** Sticky bottom pagination bar for full-screen page tables. */
export function PageTablePagination({
  config,
}: {
  config: TablePaginationConfig | false | undefined;
}) {
  if (!config || config.enabled === false) return null;
  return (
    <div className="sticky bottom-0 z-40 -mx-3 border-t bg-background/95 px-3 py-2 backdrop-blur sm:mx-0 sm:px-0">
      <TablePagination config={config} />
    </div>
  );
}

/**
 * Table in its card, with optional pagination below. card={false}
 * for a page's one main table: no card, full-screen region with a
 * sticky header (see Table variant="page").
 */
export function DataTable({
  pagination,
  card = true,
  cardClassName,
  className,
  children,
  ...props
}: TableHTMLAttributes<HTMLTableElement> & {
  pagination?: TablePaginationConfig | false | undefined;
  card?: boolean | undefined;
  cardClassName?: string | undefined;
}) {
  const table = (
    <Table className={className} variant={card ? undefined : "page"} {...props}>
      {children}
    </Table>
  );
  if (card) {
    return (
      <>
        <TableCard className={cardClassName}>{table}</TableCard>
        <TablePagination config={pagination} />
      </>
    );
  }
  // Page table: pagination sticks to the viewport bottom while the
  // table region scrolls, so Next is always reachable instead of
  // sitting below a full-screen scroll region. It unsticks at the
  // end of the page content, where notes and the footer follow.
  return (
    <>
      {table}
      <PageTablePagination config={pagination} />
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
  sticky,
  column,
  className,
  buttonClassName,
}: StickyProps & {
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
      <TableHead
        sticky={sticky}
        column={column}
        className={cn(align === "right" && "text-right", className)}
      >
        {children}
      </TableHead>
    );
  }
  return (
    <TableHead
      sticky={sticky}
      column={column}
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
