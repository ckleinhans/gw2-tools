"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { CurrencyLabel } from "@/components/item-link";
import { Money } from "@/components/money";
import { NoteCallout } from "@/components/tool-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type {
  AccountOverview,
  AccountSessionStatus,
} from "@/lib/account-types";
import { formatCount, formatDateTime } from "@/lib/format";

/**
 * Account connect/overview island. The API key lives in this
 * component's state only until submit, is sent once in a POST body,
 * and is cleared immediately; the session afterwards is the
 * httpOnly subtoken cookie the browser JS cannot read.
 */

interface AccountResponse {
  status: AccountSessionStatus;
  overview?: AccountOverview;
}

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as {
      error?: { message?: string };
    };
    return body.error?.message ?? `Request failed (${response.status}).`;
  } catch {
    return `Request failed (${response.status}).`;
  }
}

declare global {
  interface Window {
    turnstile?: {
      render: (
        element: HTMLElement,
        options: {
          sitekey: string;
          callback: (token: string) => void;
          "expired-callback"?: () => void;
        },
      ) => string;
      remove: (widgetId: string) => void;
    };
  }
}

/** Cloudflare Turnstile widget, only when a site key is configured. */
function TurnstileWidget({
  siteKey,
  onToken,
}: {
  siteKey: string;
  onToken: (token: string | null) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let widgetId: string | undefined;
    let cancelled = false;
    const render = () => {
      if (cancelled || !containerRef.current || !window.turnstile) return;
      widgetId = window.turnstile.render(containerRef.current, {
        sitekey: siteKey,
        callback: (token) => onToken(token),
        "expired-callback": () => onToken(null),
      });
    };
    if (window.turnstile) {
      render();
    } else {
      const script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js";
      script.async = true;
      script.onload = render;
      document.head.appendChild(script);
    }
    return () => {
      cancelled = true;
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId);
    };
  }, [siteKey, onToken]);

  return <div ref={containerRef} aria-label="Bot check" />;
}

export function AccountPanel({
  turnstileSiteKey,
}: {
  turnstileSiteKey?: string | undefined;
}) {
  const [status, setStatus] = useState<AccountSessionStatus | null>(null);
  const [overview, setOverview] = useState<AccountOverview | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async (refresh: boolean) => {
    const response = await fetch("/api/account", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh }),
    });
    if (!response.ok) throw new Error(await readError(response));
    const body = (await response.json()) as AccountResponse;
    setStatus(body.status);
    setOverview(body.overview ?? null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/account/session");
        if (!response.ok || cancelled) return;
        const body = (await response.json()) as AccountResponse;
        if (cancelled) return;
        setStatus(body.status);
        if (body.status.connected) await loadOverview(false);
      } catch {
        // Status check is best-effort; the connect form still works.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadOverview]);

  const connect = async () => {
    const key = apiKey.trim();
    if (!key) return;
    setApiKey(""); // Clear before the request; never keep it around.
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/account/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apiKey: key,
          ...(turnstileToken ? { turnstileToken } : {}),
        }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const body = (await response.json()) as AccountResponse;
      setStatus(body.status);
      setOverview(body.overview ?? null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Connect failed.");
    } finally {
      setBusy(false);
    }
  };

  const forget = async () => {
    setBusy(true);
    setError(null);
    try {
      await fetch("/api/account/session", { method: "DELETE" });
      setStatus(null);
      setOverview(null);
    } finally {
      setBusy(false);
    }
  };

  const refresh = async () => {
    setBusy(true);
    setError(null);
    try {
      await loadOverview(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Refresh failed.");
      setStatus(null);
      setOverview(null);
    } finally {
      setBusy(false);
    }
  };

  if (status?.connected && overview) {
    return (
      <div className="flex flex-col gap-5">
        <section aria-labelledby="account-overview-heading">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="account-overview-heading" className="text-lg font-semibold">
              {overview.accountName}
            </h2>
            <Badge variant="secondary">
              session until {formatDateTime(status.expiresAt)}
            </Badge>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void refresh()}
            >
              {busy ? "Refreshing…" : "Refresh account data"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => void forget()}
            >
              Forget key / disconnect
            </Button>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Data fetched {formatDateTime(overview.fetchedAt)} (cached up to 5
            minutes; character data can lag a few minutes behind the game).
            Scopes in use: {overview.scopes.join(", ")}.
          </p>
          {error && (
            <p role="alert" className="mt-2 text-sm text-loss">
              {error}
            </p>
          )}
          {overview.missingScopes.length > 0 && (
            <NoteCallout title="Some permissions are missing">
              <p>
                Your key does not grant: {overview.missingScopes.join(", ")}.
                The sections below that need them are unavailable, and the craft
                solver cannot use that data. Create a key with account,
                inventories, characters, wallet, and unlocks (plus progression
                for daily crafting) for the full picture.
              </p>
            </NoteCallout>
          )}
          {overview.warnings.map((warning) => (
            <NoteCallout key={warning} title="Partial data">
              <p>{warning}</p>
            </NoteCallout>
          ))}
        </section>

        <section aria-labelledby="account-wallet-heading">
          <h3 id="account-wallet-heading" className="font-medium">
            Wallet
          </h3>
          {overview.wallet === null ? (
            <p className="text-sm text-muted-foreground">
              Needs the wallet permission.
            </p>
          ) : (
            <div className="mt-2 min-w-0 max-w-full overflow-clip rounded-xl border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Currency</TableHead>
                    <TableHead className="text-right">Balance</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {overview.wallet
                    .filter((entry) => entry.value > 0)
                    .map((entry) => (
                      <TableRow key={entry.currencyId}>
                        <TableCell>
                          <CurrencyLabel name={entry.name} icon={entry.icon} />
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {entry.slug === "coin" ? (
                            <Money copper={entry.value} />
                          ) : (
                            formatCount(entry.value)
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                </TableBody>
              </Table>
            </div>
          )}
        </section>

        <section aria-labelledby="account-inventory-heading">
          <h3 id="account-inventory-heading" className="font-medium">
            Owned items
          </h3>
          <p className="text-sm text-muted-foreground">
            {formatCount(overview.inventory.totalItems)} items across{" "}
            {formatCount(overview.inventory.distinctItems)} distinct item ids
            are counted as owned by the{" "}
            <Link href="/craft" className="underline">
              craft list solver
            </Link>
            : material storage{" "}
            {overview.inventory.materials
              ? formatCount(overview.inventory.materials.totalItems)
              : "—"}
            , bank{" "}
            {overview.inventory.bank
              ? formatCount(overview.inventory.bank.totalItems)
              : "—"}
            , shared slots{" "}
            {overview.inventory.shared
              ? formatCount(overview.inventory.shared.totalItems)
              : "—"}
            , character bags{" "}
            {overview.inventory.characters
              ? formatCount(overview.inventory.characters.totalItems)
              : "—"}
            . Everything in bags counts, including gear you may want to keep —
            check the solver&apos;s “owned items used” list before crafting.
          </p>
        </section>

        <section aria-labelledby="account-disciplines-heading">
          <h3 id="account-disciplines-heading" className="font-medium">
            Crafting disciplines
          </h3>
          {overview.disciplines === null ? (
            <p className="text-sm text-muted-foreground">
              Needs the characters permission.
            </p>
          ) : overview.disciplines.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No crafting disciplines found on your characters.
            </p>
          ) : (
            <ul className="mt-1 flex flex-col gap-1 text-sm">
              {overview.disciplines.map((entry) => (
                <li key={entry.discipline}>
                  <span className="font-medium">{entry.discipline}</span>{" "}
                  {entry.rating}
                  <span className="text-muted-foreground">
                    {" "}
                    (
                    {entry.characters
                      .map((c) => `${c.name} ${c.rating}`)
                      .join(", ")}
                    )
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-1 text-sm text-muted-foreground">
            Unlocked recipes:{" "}
            {overview.unlockedRecipeCount === null
              ? "unknown (needs the unlocks permission)"
              : formatCount(overview.unlockedRecipeCount)}
            . With account data applied, the solver only uses recipes you have
            unlocked and disciplines you have the rating for.
          </p>
        </section>

        <section aria-labelledby="account-daily-heading">
          <h3 id="account-daily-heading" className="font-medium">
            Daily crafting
          </h3>
          {overview.dailyCrafting === null ? (
            <p className="text-sm text-muted-foreground">
              Needs the progression permission.
            </p>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                {overview.dailyCrafting.doneCount} of{" "}
                {overview.dailyCrafting.total} done today.
              </p>
              <ul className="mt-1 flex flex-col gap-1 text-sm">
                {overview.dailyCrafting.entries.map((entry) => (
                  <li key={entry.id}>
                    <Badge variant={entry.done ? "secondary" : "warning"}>
                      {entry.done ? "done" : "not yet"}
                    </Badge>{" "}
                    {entry.label}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>
    );
  }

  return (
    <section aria-labelledby="account-connect-heading" className="max-w-xl">
      <h2 id="account-connect-heading" className="text-lg font-semibold">
        Connect your GW2 API key
      </h2>
      <form
        className="mt-3 flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void connect();
        }}
      >
        <div>
          <label
            htmlFor="account-api-key"
            className="mb-1 block text-sm font-medium"
          >
            API key
          </label>
          <Input
            id="account-api-key"
            type="password"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            placeholder="XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXXXXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={200}
          />
          <p className="mt-1 text-sm text-muted-foreground">
            Create a key at{" "}
            <a
              href="https://account.arena.net/applications"
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              account.arena.net/applications
            </a>{" "}
            with the <strong>account</strong>, <strong>inventories</strong>,{" "}
            <strong>characters</strong>, <strong>wallet</strong>, and{" "}
            <strong>unlocks</strong> permissions (add{" "}
            <strong>progression</strong> for daily crafting). GW2 API keys are
            read-only; this site never needs tradingpost, guilds, or other
            scopes and will not use them if present.
          </p>
        </div>
        {turnstileSiteKey && (
          <TurnstileWidget
            siteKey={turnstileSiteKey}
            onToken={setTurnstileToken}
          />
        )}
        <div>
          <Button type="submit" disabled={busy || apiKey.trim().length === 0}>
            {busy ? "Connecting…" : "Connect"}
          </Button>
        </div>
        {error && (
          <p role="alert" className="text-sm text-loss">
            {error}
          </p>
        )}
      </form>
    </section>
  );
}
