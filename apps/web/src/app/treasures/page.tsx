import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { isTreasuresConfigured } from "@gw2-tools/gw2-api/treasures";

export const metadata: Metadata = {
  title: "gw2treasures cross-check",
  description:
    "How this site optionally cross-checks its container contents and " +
    "Mystic Forge recipes against gw2treasures.com, and why container " +
    "contents are not drop probabilities.",
};
// Whether the integration is configured is read from the server
// environment at request time; the key itself never leaves the server.
export const dynamic = "force-dynamic";

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="text-xl font-semibold">
        {title}
      </h2>
      <div className="flex max-w-3xl flex-col gap-2 text-muted-foreground">
        {children}
      </div>
    </section>
  );
}

/**
 * Explains the optional gw2treasures.com integration: what it
 * cross-checks, whether it is configured on this deployment, and the
 * contents-are-not-probabilities caveat. Only the configured/not
 * boolean is rendered — never the key.
 */
export default function TreasuresPage() {
  const configured = isTreasuresConfigured(process.env);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold tracking-tight">
          gw2treasures cross-check
        </h1>
        <p className="max-w-3xl text-muted-foreground">
          Some of the data behind these tools — what can come out of a bag or
          chest, and which four items the Mystic Forge turns into what — is not
          in the official Guild Wars 2 API. It comes from community research,
          mainly the wiki. This site can optionally cross-check that data
          against{" "}
          <a
            href="https://en.gw2treasures.com/dev/api"
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2"
          >
            gw2treasures.com
          </a>
          , an independent Guild Wars 2 database, so disagreements between the
          two sources surface instead of silently pricing a bag or a forge
          recipe from stale data. Everything the official API does provide —
          items, prices, crafting recipes — still comes from the official API;
          gw2treasures only fills the container-contents and Mystic Forge gap.
        </p>
      </div>

      <section
        aria-labelledby="treasures-status-heading"
        className="max-w-3xl rounded-xl border px-4 py-3"
      >
        <h2 id="treasures-status-heading" className="font-semibold">
          Status on this site
        </h2>
        {configured ? (
          <p className="mt-2 text-sm text-muted-foreground">
            The gw2treasures cross-check is{" "}
            <strong className="text-foreground">configured</strong> here. A
            server-side application key is set, so container contents and Mystic
            Forge recipes can be compared against gw2treasures. The key
            identifies this site to gw2treasures for rate limiting; it is not a
            player account key, it is never sent to your browser, and nothing
            about your account is involved.
          </p>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">
            The gw2treasures cross-check is{" "}
            <strong className="text-foreground">not configured</strong> here, so
            it is off. Everything else works as usual: bag values and forge
            recipes use the wiki-sourced data described in the{" "}
            <Link href="/guide" className="underline underline-offset-2">
              guide
            </Link>
            . Whoever runs this site can turn the cross-check on by registering
            an application with gw2treasures and setting the{" "}
            <code>GW2TREASURES_API_KEY</code> environment variable on the
            server.
          </p>
        )}
      </section>

      <Section id="what" title="What gets cross-checked">
        <ul className="flex list-disc flex-col gap-1 pl-5">
          <li>
            <strong className="text-foreground">Container contents:</strong> for
            each bag, chest, or other container, the list of items and
            currencies gw2treasures says can come out of it, compared with the
            drop list used here. Drops one source lists and the other does not
            are flagged for a human to look at.
          </li>
          <li>
            <strong className="text-foreground">Mystic Forge recipes:</strong>{" "}
            the recipes gw2treasures lists for an item, compared with the forge
            recipes used here — same ingredients, same yield, or a flag.
          </li>
        </ul>
        <p>
          The cross-check only reports differences. It never overwrites the data
          behind the tools on its own, because either source can be the one that
          is out of date.
        </p>
      </Section>

      <Section id="caveat" title="Contents are not probabilities">
        <p>
          gw2treasures labels each possible container drop{" "}
          <strong className="text-foreground">Guaranteed</strong> (it always
          drops), <strong className="text-foreground">Choice</strong> (you pick
          it from a choice chest), or{" "}
          <strong className="text-foreground">Chance</strong> (it may or may not
          drop). That is a list of what <em>can</em> come out — it does not say
          how often. A &ldquo;Chance&rdquo; drop might appear in most openings
          or in one opening in ten thousand, and the contents list cannot tell
          you which.
        </p>
        <p>
          So the cross-check can confirm that a drop exists, and that a
          guaranteed drop matches the amount used here, but it can never price a
          container by itself. The bag values on this site still come from
          measured average yields — players opening containers and recording
          what they got — as explained in the{" "}
          <Link href="/guide" className="underline underline-offset-2">
            guide
          </Link>
          . Treat any site that turns a contents list into an expected value
          without measured drop rates with suspicion.
        </p>
      </Section>
    </div>
  );
}
