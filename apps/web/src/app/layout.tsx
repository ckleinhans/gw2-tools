import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { QueryProvider } from "@/components/query-provider";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fafafa" },
    { media: "(prefers-color-scheme: dark)", color: "#171717" },
  ],
};

export const metadata: Metadata = {
  title: {
    default: "GW2 Tools — unofficial Guild Wars 2 profit tools",
    template: "%s | GW2 Tools (unofficial)",
  },
  description:
    "Unofficial Guild Wars 2 crafting and trading-post profit tools: " +
    "craft costs, spreads, salvage and Mystic Forge expected value, " +
    "and price history. Not affiliated with ArenaNet or NCSOFT.",
};

// Applies the stored/system theme before first paint (no flash).
// Static string, no user input; CSP allows inline scripts for this
// and Next's own hydration bootstrap (see next.config.ts).
const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem("theme");if(t==="dark"||(!t&&window.matchMedia("(prefers-color-scheme: dark)").matches)){document.documentElement.classList.add("dark")}}catch(e){}})()`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="flex min-h-screen min-w-0 flex-col overflow-x-clip">
        <QueryProvider>
          <SiteHeader />
          <main className="mx-auto w-full min-w-0 max-w-6xl flex-1 px-3 py-4 sm:px-4 sm:py-6">
            {children}
          </main>
          <SiteFooter />
        </QueryProvider>
      </body>
    </html>
  );
}
