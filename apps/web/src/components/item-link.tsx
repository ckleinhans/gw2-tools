import Image from "next/image";
import Link from "next/link";

import { itemHref } from "@/lib/format";
import { cn } from "@/lib/utils";

const RARITY_CLASSES: Record<string, string> = {
  Junk: "text-neutral-500",
  Basic: "text-foreground",
  Fine: "text-sky-600 dark:text-sky-400",
  Masterwork: "text-green-600 dark:text-green-400",
  Rare: "text-yellow-600 dark:text-yellow-400",
  Exotic: "text-orange-600 dark:text-orange-400",
  Ascended: "text-pink-600 dark:text-pink-400",
  Legendary: "text-purple-600 dark:text-purple-400",
};

export function rarityClass(rarity: string | null | undefined): string {
  return (rarity && RARITY_CLASSES[rarity]) || "text-foreground";
}

/**
 * Item icon, hotlinked from ArenaNet's render CDN (standard fan-site
 * practice; no game assets in the repo). Only that host is rendered —
 * icon URLs come from the database, so anything else is dropped
 * rather than loaded.
 */
export function ItemIcon({
  icon,
  size = 24,
  className,
}: {
  icon: string | null | undefined;
  size?: number;
  className?: string;
}) {
  let src: string | null = null;
  if (icon) {
    try {
      const url = new URL(icon);
      if (
        url.protocol === "https:" &&
        url.hostname === "render.guildwars2.com"
      ) {
        src = url.toString();
      }
    } catch {
      src = null;
    }
  }
  if (!src) {
    return (
      <span
        aria-hidden
        className={cn("inline-block shrink-0 rounded bg-muted", className)}
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <Image
      src={src}
      alt=""
      width={size}
      height={size}
      className={cn("shrink-0 rounded", className)}
      // Icons are tiny and CDN-cached; skip the optimizer round-trip.
      unoptimized
    />
  );
}

export function ItemLink({
  id,
  name,
  icon,
  rarity,
  iconSize = 24,
  className,
}: {
  id: number;
  name: string;
  icon?: string | null | undefined;
  rarity?: string | null | undefined;
  iconSize?: number;
  className?: string;
}) {
  return (
    <Link
      href={itemHref(id, name)}
      title={name}
      className={cn(
        // flex (not inline-flex) + max-w-full so the link is bounded by
        // its table cell; min-w-0 on the name span lets truncate engage
        // instead of overflowing into neighbouring columns.
        "flex min-h-10 min-w-0 max-w-full items-center gap-2 font-medium hover:underline sm:min-h-0",
        rarityClass(rarity),
        className,
      )}
    >
      <ItemIcon icon={icon} size={iconSize} />
      <span className="min-w-0 truncate">{name}</span>
    </Link>
  );
}

/**
 * Currency name with its icon, the currency counterpart of ItemLink.
 * Currencies have no item page, so this is not a link; it exists so
 * wallet/exchange/route lists format currencies the same way item
 * names are formatted instead of as bare text.
 */
export function CurrencyLabel({
  name,
  icon,
  iconSize = 18,
  className,
}: {
  name: string;
  icon?: string | null | undefined;
  iconSize?: number;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5", className)}>
      <ItemIcon icon={icon} size={iconSize} />
      <span className="min-w-0 truncate">{name}</span>
    </span>
  );
}
