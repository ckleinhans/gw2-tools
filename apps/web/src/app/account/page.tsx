import type { Metadata } from "next";

import { AccountPanel } from "@/components/account-panel";

export const metadata: Metadata = {
  title: "Account",
  description:
    "Connect a Guild Wars 2 API key to see your wallet, materials, " +
    "disciplines, and daily crafting, and to make the craft solver " +
    "aware of what you already own (unofficial).",
};
// Personalized and env-configured (Turnstile site key): never cached.
export const dynamic = "force-dynamic";

/**
 * Account page (Component 9). The privacy explanation is
 * server-rendered so it is readable before any JavaScript runs and
 * before a key is typed; the interactive panel is a client island.
 */
export default function AccountPage() {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold tracking-tight">Account</h1>
        <p className="max-w-3xl text-muted-foreground">
          Connect a Guild Wars 2 API key to see your wallet, owned materials,
          crafting disciplines, unlocked recipes, and daily crafting status —
          and to let the craft list solver subtract what you already own and
          respect your unlocks and discipline ratings.
        </p>
      </div>

      <section
        aria-labelledby="account-privacy-heading"
        className="max-w-3xl rounded-xl border px-4 py-3"
      >
        <h2 id="account-privacy-heading" className="font-semibold">
          How your key is handled
        </h2>
        <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground">
          <li>
            Your API key is sent once, in the body of a POST request (never in a
            URL), and used on the server only to check its permissions and mint
            a <strong>subtoken</strong>: a scoped, expiring derivative
            credential restricted to the account endpoints this site reads. The
            key itself is then discarded — it is not stored in a database,
            cookie, or log, and this site cannot recover it.
          </li>
          <li>
            Your browser holds only that subtoken, in a signed{" "}
            <strong>httpOnly cookie</strong> page JavaScript cannot read. It
            expires after <strong>2 hours</strong>. Only the permissions this
            site uses are carried over (account, inventories, characters,
            wallet, unlocks, progression); extra scopes on your key, like
            tradingpost, are dropped.
          </li>
          <li>
            Account data is cached in server memory for up to 5 minutes, keyed
            by a hash of the subtoken, so repeat views do not hammer the GW2
            API. Nothing about your account is written to the site database.
          </li>
          <li>
            GW2 API keys are <strong>read-only</strong>: they cannot move items,
            spend currency, or change anything on your account. You can delete
            the key at any time at{" "}
            <a
              href="https://account.arena.net/applications"
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              account.arena.net/applications
            </a>
            , which immediately invalidates sessions derived from it.
          </li>
          <li>
            “Forget key / disconnect” clears the cookie and the server cache
            immediately. The subtoken itself cannot be revoked with ArenaNet; it
            simply expires within its 2-hour lifetime, and it can only read the
            scoped account data above.
          </li>
        </ul>
      </section>

      <AccountPanel
        turnstileSiteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY}
      />
    </div>
  );
}
