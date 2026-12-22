import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { CurrencyLabel, ItemLink } from "@/components/item-link";
import { Money } from "@/components/money";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ACCOUNT_VALUE_SOURCE_LABELS,
  type AccountValueSource,
} from "@/lib/account-value";
import { formatAge, formatCount, formatDateTime } from "@/lib/format";
import { decodeSession, SESSION_COOKIE } from "@/server/account-session";
import {
  defaultAccountValueDeps,
  getAccountValue,
  type AccountValueResult,
} from "@/server/account-value";
import { safe } from "@/server/safe";

export const metadata: Metadata = {
  title: "Account value",
  description:
    "What your Guild Wars 2 bank, material storage, character bags, " +
    "and wallet are worth at current trading post prices (unofficial).",
};
// Personalized from the session cookie: never cached or prerendered.
export const dynamic = "force-dynamic";

/**
 * Account value page. Server-rendered from the existing account
 * session (scoped subtoken in the httpOnly cookie); with no session
 * it explains itself and links to /account to connect. Account data
 * is fetched for this view only and never stored.
 */
export default async function AccountValuePage() {
  const cookieStore = await cookies();
  const session = decodeSession(cookieStore.get(SESSION_COOKIE)?.value);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold tracking-tight">Account value</h1>
        <p className="max-w-3xl text-muted-foreground">
          What everything you are sitting on would fetch if you sold it:
          material storage, bank, shared inventory, character bags, and wallet
          currencies, priced against the current trading post.
        </p>
      </div>
      {session === null ? (
        <ConnectPrompt
          title="Connect your account to see its value"
          body={
            "This page reads your bank, materials, character bags, and " +
            "wallet through the same short-lived, read-only session as " +
            "the account page. Nothing is stored: the numbers are worked " +
            "out for this view and then thrown away."
          }
        />
      ) : (
        <AccountValueBody
          result={await safe(
            "account-value",
            () => getAccountValue(session, defaultAccountValueDeps()),
            { status: "unavailable" } as AccountValueResult,
          )}
        />
      )}
    </div>
  );
}

function ConnectPrompt({ title, body }: { title: string; body: string }) {
  return (
    <EmptyState title={title}>
      <p>{body}</p>
      <p className="mt-4">
        <Link href="/account" className={buttonVariants()}>
          Connect on the account page
        </Link>
      </p>
    </EmptyState>
  );
}

function sourceList(
  sources: Partial<Record<AccountValueSource, number>>,
): string {
  return Object.entries(sources)
    .map(
      ([source, count]) =>
        `${ACCOUNT_VALUE_SOURCE_LABELS[source as AccountValueSource]} ${formatCount(count)}`,
    )
    .join(" · ");
}

function AccountValueBody({ result }: { result: AccountValueResult }) {
  if (result.status === "unavailable") {
    return (
      <ConnectPrompt
        title="Account value is unavailable right now"
        body={
          "Something went wrong working out the valuation. Your session " +
          "is untouched; refresh in a moment, or reconnect on the " +
          "account page if it keeps happening."
        }
      />
    );
  }
  if (result.status === "session-expired") {
    return (
      <ConnectPrompt
        title="Your account session has expired"
        body={
          "Sessions last two hours and then stop working. Connect your " +
          "API key again to see a fresh valuation."
        }
      />
    );
  }

  const { valuation } = result;
  const anySectionOk =
    result.sections.some((section) => section.status === "ok") ||
    result.walletSection.status === "ok";
  const walletRows = valuation.wallet.filter((entry) => entry.amount > 0);

  return (
    <>
      <p className="text-sm text-muted-foreground">
        {result.accountName} · account data fetched{" "}
        <time
          dateTime={result.fetchedAt}
          title={formatDateTime(result.fetchedAt)}
        >
          {formatAge(result.fetchedAt)}
        </time>
        {result.pricesAsOf && (
          <>
            {" · "}prices as of{" "}
            <time
              dateTime={result.pricesAsOf}
              title={formatDateTime(result.pricesAsOf)}
            >
              {formatAge(result.pricesAsOf)}
            </time>
          </>
        )}
      </p>

      {!result.pricesAvailable && (
        <p
          role="alert"
          className="max-w-3xl rounded-xl border px-4 py-3 text-sm"
        >
          The price database could not be read, so items and converted
          currencies are shown as unpriced below. Coin in your wallet is still
          exact. Try again shortly.
        </p>
      )}

      {anySectionOk ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>If you listed it all</CardTitle>
              <CardDescription>
                Net of trading post fees, listing one copper under the current
                lowest sell price. Patient money: sales are not guaranteed, and
                dumping a whole stack at once would move the price.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-3xl font-bold">
                <Money copper={valuation.totalListValue} />
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                Items <Money copper={valuation.itemsListValue} /> · wallet{" "}
                <Money copper={valuation.walletValue} />
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>If you sold it right now</CardTitle>
              <CardDescription>
                Net of fees, selling into the current highest buy orders.
                Faster, usually less, and it assumes those buy orders are deep
                enough for everything you hold.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-3xl font-bold">
                <Money copper={valuation.totalInstantValue} />
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                Items <Money copper={valuation.itemsInstantValue} /> · wallet{" "}
                <Money copper={valuation.walletValue} />
              </p>
            </CardContent>
          </Card>
        </div>
      ) : (
        <p className="max-w-3xl rounded-xl border px-4 py-3 text-sm">
          Nothing could be valued with the permissions on this session. The
          sections below say what is missing.
        </p>
      )}

      <section aria-labelledby="account-value-sources-heading">
        <h2
          id="account-value-sources-heading"
          className="mb-2 text-xl font-semibold"
        >
          Where it sits
        </h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Source</TableHead>
              <TableHead className="text-right">Listed</TableHead>
              <TableHead className="text-right">Instant sell</TableHead>
              <TableHead className="text-right">Items</TableHead>
              <TableHead className="text-right">Unpriced</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.sections.map((section) => (
              <TableRow key={section.source}>
                <TableCell className="font-medium">
                  {section.label}
                  {section.message && (
                    <p className="mt-1 max-w-md text-sm font-normal text-muted-foreground">
                      {section.message}
                    </p>
                  )}
                </TableCell>
                <TableCell className="text-right">
                  <Money copper={section.valuation?.listValue ?? null} />
                </TableCell>
                <TableCell className="text-right">
                  <Money copper={section.valuation?.instantValue ?? null} />
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {section.valuation
                    ? `${formatCount(section.valuation.totalUnits)} (${formatCount(section.valuation.distinctItems)} kinds)`
                    : "—"}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {section.valuation
                    ? `${formatCount(section.valuation.unpricedUnits)} (${formatCount(section.valuation.unpricedDistinct)} kinds)`
                    : "—"}
                </TableCell>
              </TableRow>
            ))}
            <TableRow>
              <TableCell className="font-medium">
                Wallet
                {result.walletSection.message && (
                  <p className="mt-1 max-w-md text-sm font-normal text-muted-foreground">
                    {result.walletSection.message}
                  </p>
                )}
              </TableCell>
              <TableCell className="text-right">
                <Money
                  copper={
                    result.walletSection.status === "ok"
                      ? valuation.walletValue
                      : null
                  }
                />
              </TableCell>
              <TableCell className="text-right">
                <Money
                  copper={
                    result.walletSection.status === "ok"
                      ? valuation.walletValue
                      : null
                  }
                />
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {result.walletSection.status === "ok"
                  ? `${formatCount(walletRows.length)} currencies`
                  : "—"}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {result.walletSection.status === "ok"
                  ? `${formatCount(valuation.unpricedCurrencies)} currencies`
                  : "—"}
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </section>

      {valuation.topHoldings.length > 0 && (
        <section aria-labelledby="account-value-top-heading">
          <h2
            id="account-value-top-heading"
            className="mb-2 text-xl font-semibold"
          >
            Biggest holdings
          </h2>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Item</TableHead>
                <TableHead className="text-right">Count</TableHead>
                <TableHead className="text-right">Each, listed</TableHead>
                <TableHead className="text-right">Listed total</TableHead>
                <TableHead className="text-right">Instant total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {valuation.topHoldings.map((holding) => (
                <TableRow key={holding.id}>
                  <TableCell>
                    <ItemLink
                      id={holding.id}
                      name={holding.name}
                      icon={holding.icon}
                      rarity={holding.rarity}
                    />
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {sourceList(holding.sources)}
                      {holding.boundCount > 0 &&
                        ` · plus ${formatCount(holding.boundCount)} bound, not valued`}
                    </p>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(holding.count)}
                  </TableCell>
                  <TableCell className="text-right">
                    <Money copper={holding.listUnit} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Money copper={holding.listValue} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Money copper={holding.instantValue} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      )}

      {walletRows.length > 0 && (
        <section aria-labelledby="account-value-wallet-heading">
          <h2
            id="account-value-wallet-heading"
            className="mb-2 text-xl font-semibold"
          >
            Wallet
          </h2>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Currency</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead className="text-right">Value</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {walletRows.map((entry) => (
                <TableRow key={entry.currencyId}>
                  <TableCell className="font-medium">
                    <CurrencyLabel name={entry.name} icon={entry.icon} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(entry.amount)}
                  </TableCell>
                  <TableCell className="text-right">
                    {entry.value === null ? (
                      <span className="text-muted-foreground">unpriced</span>
                    ) : (
                      <Money copper={entry.value} />
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      )}

      <section
        aria-labelledby="account-value-caveats-heading"
        className="max-w-3xl rounded-xl border px-4 py-3"
      >
        <h2 id="account-value-caveats-heading" className="font-semibold">
          What these numbers leave out
        </h2>
        <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground">
          <li>
            {formatCount(valuation.unpricedUnits)} items (
            {formatCount(valuation.unpricedDistinct)} kinds) are not valued at
            all
            {valuation.boundUnits > 0 &&
              `, including ${formatCount(valuation.boundUnits)} account- or character-bound items (${formatCount(valuation.boundDistinct)} kinds) that cannot be sold on the trading post`}
            . Bound gear and materials can still be useful; they just have no
            sale price, so the totals are a floor, not the whole story.
          </li>
          <li>
            Equipped gear is not counted, only what is in bags. Trading post
            listings and buy orders you already have open are not counted
            either, and neither are guild bank contents.
          </li>
          <li>
            Wallet currencies other than coin are valued at the best known
            conversion route (for example, buying something with laurels and
            selling it). Daily caps and conversion effort are not factored in,
            so a huge stockpile will overstate what you could actually realize
            quickly.
            {valuation.unpricedCurrencies > 0 &&
              ` ${formatCount(valuation.unpricedCurrencies)} held ${valuation.unpricedCurrencies === 1 ? "currency has" : "currencies have"} no known conversion and ${valuation.unpricedCurrencies === 1 ? "is" : "are"} left unpriced.`}
          </li>
          <li>
            Prices move. Account data can lag a few minutes behind the game
            (character bags especially), and trading post prices here refresh on
            their own cycle, so treat this as a snapshot, not a quote.
            Refreshing the page fetches fresh account data; nothing about your
            account is stored between views.
          </li>
        </ul>
      </section>
    </>
  );
}
