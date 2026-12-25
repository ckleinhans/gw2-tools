import type { ReactNode } from "react";

import { FreshnessLine } from "@/components/freshness";
import { CurrencyLabel, ItemLink } from "@/components/item-link";
import { Money } from "@/components/money";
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
 * Shared chrome for the tool pages: header with data-age line and
 * small table cell helpers. Filter fields live in filter-form.tsx,
 * table card/pagination/sort in ui/table.tsx. Pages stay
 * server-rendered; only genuinely interactive islands (craft list,
 * calculators) are client components.
 */

/** Page title size for every page, tool or not. */
export function PageTitle({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <h1
      className={cn(
        "break-words text-2xl font-bold tracking-tight sm:text-3xl",
        className,
      )}
    >
      {children}
    </h1>
  );
}

/**
 * Page header: title, optional description, optional data-age line.
 * ToolHeader is the freshness-required form most tool pages use.
 */
export function PageHeader({
  title,
  description,
  descriptionClassName,
  freshness,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  descriptionClassName?: string;
  freshness?: Freshness;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <PageTitle>{title}</PageTitle>
      {description && (
        <p className={cn("w-full text-muted-foreground", descriptionClassName)}>
          {description}
        </p>
      )}
      {freshness && <FreshnessLine freshness={freshness} />}
      {children}
    </div>
  );
}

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
    <PageHeader title={title} description={description} freshness={freshness}>
      {children}
    </PageHeader>
  );
}

/** Section heading size for page-level sections. */
export function SectionHeading({
  id,
  children,
  className,
}: {
  id?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <h2 id={id} className={cn("text-xl font-semibold", className)}>
      {children}
    </h2>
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
