import type {
  HTMLAttributes,
  TableHTMLAttributes,
  TdHTMLAttributes,
  ThHTMLAttributes,
} from "react";

import { TableScroll } from "@/components/ui/table-scroll";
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
