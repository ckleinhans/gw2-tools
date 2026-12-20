import { Skeleton } from "@/components/ui/skeleton";

/**
 * Instant navigation shell for every route.
 *
 * Tool pages read `searchParams`, which makes them dynamic
 * (server-rendered per request) despite `revalidate = 60`. Without a
 * loading boundary, Next.js cannot prefetch anything useful for a
 * dynamic route and a click shows no feedback until the full RSC
 * payload arrives — the page feels dead, especially in dev where the
 * route also compiles on first visit. With this boundary the shell
 * (header/nav from the layout plus this skeleton) renders/prefetches
 * immediately and streams the page in when its queries resolve.
 */
export default function Loading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-9 w-72 max-w-full" />
        <Skeleton className="h-4 w-full max-w-2xl" />
        <Skeleton className="h-4 w-56" />
      </div>
      <div className="flex flex-col gap-2">
        {Array.from({ length: 10 }, (_, row) => (
          <Skeleton key={row} className="h-10 w-full" />
        ))}
      </div>
    </div>
  );
}
