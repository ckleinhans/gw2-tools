import { WikiAttribution } from "@/components/empty-state";
import { ReportForm } from "@/components/report-form";

export function SiteFooter() {
  return (
    <footer className="border-t">
      <div className="mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-2 break-words px-3 py-6 text-sm text-muted-foreground sm:px-4">
        <p>
          Unofficial fansite. Not affiliated with, endorsed, sponsored, or
          approved by ArenaNet LLC or NCSOFT Corporation. Game data via the
          official Guild Wars 2 API; item icons hotlinked from ArenaNet.
        </p>
        <ReportForm
          turnstileSiteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY}
        />
        <WikiAttribution />
        <p className="text-xs">
          © ArenaNet LLC. All rights reserved. NCSOFT, ArenaNet, Guild Wars,
          Guild Wars 2, GW2, and all associated logos and designs are trademarks
          or registered trademarks of NCSOFT Corporation. All other trademarks
          are the property of their respective owners.
        </p>
        <p className="text-xs">
          Prices and profit figures are estimates from trading-post data and can
          change before you act on them. Nothing here is financial advice,
          in-game or otherwise.
        </p>
      </div>
    </footer>
  );
}
