import Link from "next/link";
import type { ReactNode } from "react";

import { FreshnessLine } from "@/components/freshness";
import { CurrencyLabel, ItemLink } from "@/components/item-link";
import { Money } from "@/components/money";
import { Button } from "@/components/ui/button";
import {
  pinnedFirstCellClassName,
  pinnedFirstHeadClassName,
} from "@/components/ui/table";
import {
  formatCount,
  formatFractionPercent,
  formatPercent,
} from "@/lib/format";
import type { RecipeIngredient } from "@/lib/types";
import type { DropDetail } from "@/lib/tool-types";
import type { Freshness } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * Shared chrome for the tool pages: header with data-age line, GET
 * filter forms (shareable URLs, no client JS required), pagination,
 * and small table cell helpers. Pages stay server-rendered; only
 * genuinely interactive islands (craft list, calculators) are client
 * components.
 */

export function ToolHeader({
  title,
  description,
  freshness,
  children,
}: {
  title: string;
  description: ReactNode;
  freshness: Freshness;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <h1 className="break-words text-2xl font-bold tracking-tight sm:text-3xl">
        {title}
      </h1>
      <p className="w-full text-muted-foreground">{description}</p>
      <FreshnessLine freshness={freshness} />
      {children}
    </div>
  );
}

/**
 * Item-name table cells. Auto table layout plus a truncating ItemLink
 * will happily shrink a name column to the icon plus one character if
 * the cell only caps its width (the old max-w-0 pattern), because the
 * nowrap money/header columns claim their width first. A real minimum
 * keeps names readable; truncation with an ellipsis only kicks in
 * past the maximum. RankingsTable is the exception: it uses fixed
 * layout with a colgroup, where max-w-0 is correct.
 */
// No width cap here: globals.css caps name/list cells only when
// their table scrolls horizontally (data-table-fits="false").
export const nameCellClassName = "table-name-cell min-w-40 sm:min-w-56";

/**
 * First-column cells in wide tables pin to the left while the rest
 * scrolls sideways, so the item/container name stays visible. The
 * cap (50vw on phones, scrollable tables only) is in globals.css.
 */
export const stickyFirstCellClassName = pinnedFirstCellClassName();
export const stickyNameCellClassName = `${nameCellClassName} ${stickyFirstCellClassName}`;
/** Header counterpart: above the pinned cells, below the site header. */
export const stickyFirstHeadClassName = pinnedFirstHeadClassName();

/** Ingredient/drop list cells: same squeeze risk, slightly narrower. */
export const listCellClassName = "table-list-cell min-w-36 sm:min-w-48";

export const selectClassName =
  "h-11 max-w-full rounded-md border border-input bg-background px-2 text-base sm:h-9 sm:text-sm";

export function FilterField({
  label,
  htmlFor,
  children,
  className,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0 max-w-full", className)}>
      <label htmlFor={htmlFor} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      {children}
    </div>
  );
}

export function FilterForm({
  action,
  label,
  children,
}: {
  action: string;
  label: string;
  children: ReactNode;
}) {
  return (
    <form
      method="get"
      action={action}
      role="search"
      aria-label={label}
      className="flex flex-wrap items-end gap-x-2 gap-y-3 sm:gap-2"
    >
      {children}
      <Button type="submit" className="w-full sm:w-auto">
        Apply
      </Button>
    </form>
  );
}

export function CheckboxField({
  name,
  label,
  defaultChecked,
}: {
  name: string;
  label: string;
  defaultChecked?: boolean;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2 pr-2 text-sm sm:h-9 sm:min-h-0">
      <input type="hidden" name={name} value="false" />
      <input
        type="checkbox"
        name={name}
        value="true"
        defaultChecked={defaultChecked}
        className="size-5 shrink-0 accent-primary sm:size-4"
      />
      {label}
    </label>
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

export function Pagination({
  basePath,
  params,
  page,
  total,
  pageSize,
  noun,
}: {
  basePath: string;
  params: Record<string, string | undefined>;
  page: number;
  total: number;
  pageSize: number;
  noun: string;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground" role="status">
        {formatCount(total)} {noun}
        {total === 1 ? "" : "s"} · page {page} of {formatCount(totalPages)}
      </p>
      {totalPages > 1 && (
        <nav
          aria-label={`${noun} pages`}
          className="flex items-center justify-between gap-2"
        >
          {page > 1 ? (
            <Button asChild variant="outline" size="sm">
              <Link href={pageHref(basePath, params, page - 1)}>
                ← Previous
              </Link>
            </Button>
          ) : (
            <span />
          )}
          {page < totalPages ? (
            <Button asChild variant="outline" size="sm">
              <Link href={pageHref(basePath, params, page + 1)}>Next →</Link>
            </Button>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  );
}

export function NoteCallout({
  title,
  children,
  className,
}: {
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground",
        className,
      )}
    >
      {title && <p className="mb-1 font-medium text-foreground">{title}</p>}
      <div className="flex flex-col gap-1">{children}</div>
    </div>
  );
}

/** Signed percent cell; `fraction` means 0.25 renders as +25.0%. */
export function PercentCell({
  value,
  fraction = false,
}: {
  value: number | null;
  fraction?: boolean;
}) {
  const text = fraction ? formatFractionPercent(value) : formatPercent(value);
  return (
    <span
      className={cn(
        "whitespace-nowrap tabular-nums",
        value !== null && value > 0 && "text-profit",
        value !== null && value < 0 && "text-loss",
      )}
    >
      {text}
    </span>
  );
}

export function IngredientsList({
  ingredients,
}: {
  ingredients: RecipeIngredient[];
}) {
  if (ingredients.length === 0) {
    return <span className="text-muted-foreground">—</span>;
  }
  return (
    <ul className="flex flex-col gap-0.5">
      {ingredients.map((ingredient, index) => (
        <li key={index} className="flex min-w-0 items-center gap-1.5">
          <span className="tabular-nums text-muted-foreground">
            {formatCount(ingredient.count)}×
          </span>
          {ingredient.itemId !== null && ingredient.itemName ? (
            <ItemLink
              id={ingredient.itemId}
              name={ingredient.itemName}
              icon={ingredient.itemIcon}
              rarity={ingredient.itemRarity}
              iconSize={18}
            />
          ) : (
            <CurrencyLabel
              name={
                ingredient.currencyName ?? ingredient.currencyId ?? "Unknown"
              }
              icon={ingredient.currencyIcon}
            />
          )}
        </li>
      ))}
    </ul>
  );
}

/** Expandable per-drop EV breakdown (native details, no client JS). */
export function DropsDetails({ drops }: { drops: DropDetail[] }) {
  if (drops.length === 0) return null;
  return (
    <details className="group">
      <summary className="cursor-pointer py-2.5 text-sm text-muted-foreground hover:text-foreground sm:py-0">
        {drops.length} drop{drops.length === 1 ? "" : "s"}
      </summary>
      <ul className="mt-1 flex flex-col gap-0.5">
        {drops.map((drop, index) => (
          <li key={index} className="flex min-w-0 items-center gap-1.5 text-sm">
            <span className="tabular-nums text-muted-foreground">
              {drop.averageCount.toLocaleString("en-US", {
                maximumFractionDigits: 4,
              })}
              ×
            </span>
            {drop.itemId !== null && drop.itemName ? (
              <ItemLink
                id={drop.itemId}
                name={drop.itemName}
                icon={drop.itemIcon}
                rarity={drop.itemRarity}
                iconSize={18}
              />
            ) : (
              <CurrencyLabel
                name={drop.currencyName ?? drop.currencyId ?? "Unknown"}
                icon={drop.currencyIcon}
              />
            )}
            <span className="text-muted-foreground">
              (<Money copper={drop.valueCopper} />
              {drop.sampleSize !== null &&
                `, n=${formatCount(drop.sampleSize)}`}
              {`, ${drop.source}, ${drop.confidence} confidence`}
              {drop.stale ? ", stale" : ""})
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
