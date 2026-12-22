import path from "node:path";
import type { NextConfig } from "next";

/**
 * Security headers for the anonymous public site.
 *
 * CSP notes: `script-src 'unsafe-inline'` is required by Next's
 * hydration bootstrap and the theme pre-paint script; a nonce-based
 * policy would force every page dynamic and defeat ISR/CDN caching of
 * anonymous pages. Everything else stays locked down: no external
 * scripts, no objects, no framing, images only from self + ArenaNet's
 * icon CDN, connections only to self (internal API routes). The one
 * exception is Cloudflare Turnstile (challenges.cloudflare.com),
 * allowed so the env-gated bot check on the account connect form
 * can load when configured; nothing loads it otherwise.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://render.guildwars2.com",
  "font-src 'self' data:",
  "connect-src 'self' https://challenges.cloudflare.com",
  "frame-src https://challenges.cloudflare.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: CONTENT_SECURITY_POLICY },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=()",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  {
    key: "Strict-Transport-Security",
    value: "max-age=31536000; includeSubDomains",
  },
];

const nextConfig: NextConfig = {
  // Self-contained server bundle for the Docker runtime image.
  output: "standalone",
  experimental: {
    // Client router cache: reuse a visited/prefetched page payload
    // instead of refetching on every nav click. Data refreshes on the
    // ~minute price/compute cadence (ISR revalidate = 60), so 30s of
    // client staleness for dynamic tool pages is within the freshness
    // the UI already promises; static pages match the ISR window.
    staleTimes: { dynamic: 30, static: 60 },
  },
  // Trace workspace dependencies from the monorepo root so the standalone
  // output includes packages/* when the web app starts importing them.
  outputFileTracingRoot: path.join(process.cwd(), "../../"),
  // Workspace packages export TypeScript source; Next must transpile them.
  transpilePackages: ["@gw2-tools/core", "@gw2-tools/db", "@gw2-tools/gw2-api"],
  // Workspace packages use NodeNext-style "./schema.js" specifiers for
  // TypeScript sources. Turbopack cannot map those to .ts files, so
  // dev/build run webpack (see package.json scripts) with an
  // extension alias. Revisit if Turbopack gains extensionAlias.
  webpack: (config) => {
    config.resolve.extensionAlias = {
      ".js": [".ts", ".tsx", ".js"],
      ".mjs": [".mts", ".mjs"],
    };
    return config;
  },
  images: {
    // Item icons hotlinked from ArenaNet's render CDN only.
    remotePatterns: [{ protocol: "https", hostname: "render.guildwars2.com" }],
  },
  async redirects() {
    return [
      // The timers page was renamed to Events; keep old links working.
      { source: "/timers", destination: "/events", permanent: true },
    ];
  },
  async headers() {
    // Cache policy, mirrored for the CDN edge: hashed build assets are
    // immutable and cacheable for a year; unhashed brand/icon files get
    // a day with stale-while-revalidate; anything account-shaped or
    // personalized is no-store so no cache (browser or CDN) keeps it.
    // Anonymous API responses set their own public cache-control in
    // server/api.ts and are deliberately not overridden here.
    const noStore = [{ key: "Cache-Control", value: "no-store" }];
    const iconCache = [
      {
        key: "Cache-Control",
        value: "public, max-age=86400, stale-while-revalidate=604800",
      },
    ];
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      {
        source: "/_next/static/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      { source: "/favicon.ico", headers: iconCache },
      { source: "/icon.svg", headers: iconCache },
      { source: "/icon.png", headers: iconCache },
      { source: "/apple-icon.png", headers: iconCache },
      { source: "/brand-mark.png", headers: iconCache },
      { source: "/account", headers: noStore },
      { source: "/account/:path*", headers: noStore },
      { source: "/api/account", headers: noStore },
      { source: "/api/account/:path*", headers: noStore },
      { source: "/api/craft", headers: noStore },
    ];
  },
};

export default nextConfig;
