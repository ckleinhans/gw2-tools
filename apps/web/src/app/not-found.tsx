import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <EmptyState title="Page not found" className="mx-auto max-w-lg">
      <p className="mb-4">
        That page does not exist (or the item is not in the catalog yet).
      </p>
      <div className="flex justify-center gap-2">
        <Button asChild>
          <Link href="/">Rankings</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/items">Search items</Link>
        </Button>
      </div>
    </EmptyState>
  );
}
