import type { Metadata } from "next";
import { z } from "zod";

import { CraftBuilder } from "@/components/craft-builder";
import { ToolHeader } from "@/components/tool-ui";
import { singleParams, type RawSearchParams } from "@/lib/tool-params";
import { UNAVAILABLE_FRESHNESS } from "@/lib/types";
import { getDb } from "@/server/db";
import { getFreshness } from "@/server/queries";
import { safe } from "@/server/safe";

export const metadata: Metadata = {
  title: "Craft list",
  description:
    "Build a Guild Wars 2 craft list and get the cheapest shopping " +
    "list across buying, crafting, forging, and vendors (unofficial).",
};
// The builder is interactive and the list is client state; freshness
// still renders server-side with the shell.
export const revalidate = 60;

const paramsSchema = z.object({
  list: z.string().max(1000).catch(""),
});

export default async function CraftPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const params = paramsSchema.parse(singleParams(await searchParams));
  const freshness = await safe(
    "freshness",
    () => getFreshness(getDb()),
    UNAVAILABLE_FRESHNESS,
  );

  return (
    <div className="flex flex-col gap-5">
      <ToolHeader
        title="Craft list"
        description={
          <>
            Add items and quantities; the solver prices every ingredient by its
            cheapest route — buy, craft, forge, or vendor — and returns the
            shopping list. Your list is saved in this browser only and can be
            shared as a link. If you connect a GW2 API key on the Account page,
            the solver can also subtract what you already own and respect your
            recipe unlocks and discipline ratings.
          </>
        }
        freshness={freshness}
      />
      <CraftBuilder initialList={params.list || undefined} />
    </div>
  );
}
