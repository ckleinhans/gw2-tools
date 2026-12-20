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
  name,
  size = 24,
  className,
}: {
  icon: string | null | undefined;
  name: string;
  size?: number;
  className?: string;
}) {
  let src: string | null = null;
  if (icon) {
    try {
      const url = new URL(icon);
      if (url.protocol === "https:" && url.hostname === "render.guildwars2.com") {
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
  icon?: string | null;
  rarity?: string | null;
  iconSize?: number;
  className?: string;
}) {
  return (
    <Link
      href={itemHref(id, name)}
      className={cn(
        "inline-flex min-w-0 items-center gap-2 font-medium hover:underline",
        rarityClass(rarity),
        className,
      )}
    >
      <ItemIcon icon={icon} name={name} size={iconSize} />
      <span className="truncate">{name}</span>
    </Link>
  );
}
