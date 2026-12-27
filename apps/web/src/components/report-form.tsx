"use client";

import { useCallback, useState } from "react";

import { TurnstileWidget } from "@/components/turnstile-widget";
import { Button } from "@/components/ui/button";

/**
 * Footer bug / feature report. Snapshot is page URL, viewport, and
 * browser only — never the GW2 API key or account data.
 */
export function ReportForm({
  turnstileSiteKey,
}: {
  turnstileSiteKey?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<"bug" | "feature">("bug");
  const [description, setDescription] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [issueUrl, setIssueUrl] = useState<string | null>(null);
  const onToken = useCallback((value: string | null) => setToken(value), []);

  async function submit() {
    setBusy(true);
    setResult(null);
    try {
      const form = new FormData();
      form.set("type", type);
      form.set("description", description);
      form.set(
        "snapshot",
        JSON.stringify({
          url: window.location.pathname + window.location.search,
          viewport: `${window.innerWidth}x${window.innerHeight}`,
          userAgent: navigator.userAgent,
          language: navigator.language,
        }),
      );
      if (token) form.set("turnstileToken", token);
      if (file) form.set("attachment", file);
      const response = await fetch("/api/report", {
        method: "POST",
        body: form,
      });
      const body = (await response.json().catch(() => ({}))) as {
        issueUrl?: string;
        fallbackUrl?: string;
        error?: { message?: string };
      };
      if (response.ok && body.issueUrl) {
        setIssueUrl(body.issueUrl);
        setResult("Thanks — issue created:");
        setDescription("");
        setFile(null);
      } else if (body.fallbackUrl) {
        setIssueUrl(body.fallbackUrl);
        setResult("Reports are not configured here yet. File it on GitHub:");
      } else {
        setResult(body.error?.message ?? "Could not send the report.");
      }
    } catch {
      setResult("Could not send the report.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        Report a bug / request a feature
      </Button>
    );
  }

  return (
    <div className="flex max-w-xl flex-col gap-3 rounded-xl border bg-card p-4 text-card-foreground">
      <div className="flex gap-2" role="radiogroup" aria-label="Report type">
        {(["bug", "feature"] as const).map((value) => (
          <Button
            key={value}
            type="button"
            variant={type === value ? "default" : "outline"}
            onClick={() => setType(value)}
          >
            {value === "bug" ? "Bug" : "Feature request"}
          </Button>
        ))}
      </div>
      <label className="flex flex-col gap-1">
        <span>
          {type === "bug" ? "What went wrong?" : "What would you like?"}
        </span>
        <textarea
          className="min-h-28 rounded-md border bg-background p-2 text-foreground"
          value={description}
          maxLength={4000}
          onChange={(event) => setDescription(event.target.value)}
          placeholder={
            type === "bug"
              ? "What you did, what you expected, what happened."
              : "The feature and why it would help."
          }
        />
      </label>
      <label className="flex flex-col gap-1">
        <span>Screenshot or video (optional, 10 MB max)</span>
        <input
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp,video/mp4,video/quicktime,video/webm"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
      </label>
      <p className="text-xs">
        Attached automatically: this page&apos;s URL, viewport size, and
        browser. Never your GW2 API key or account data. Reports become public
        GitHub issues, including any attachment.
      </p>
      {turnstileSiteKey ? (
        <TurnstileWidget siteKey={turnstileSiteKey} onToken={onToken} />
      ) : null}
      <div className="flex gap-2">
        <Button
          type="button"
          disabled={busy || description.trim().length < 10}
          onClick={() => void submit()}
        >
          {busy ? "Sending..." : "Send report"}
        </Button>
        <Button type="button" variant="outline" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
      {result ? (
        <p>
          {result}{" "}
          {issueUrl ? (
            <a
              className="underline"
              href={issueUrl}
              target="_blank"
              rel="noreferrer"
            >
              {issueUrl}
            </a>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
