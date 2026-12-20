import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-contained server bundle for the Docker runtime image.
  output: "standalone",
  // Trace workspace dependencies from the monorepo root so the standalone
  // output includes packages/* when the web app starts importing them.
  outputFileTracingRoot: path.join(process.cwd(), "../../"),
  // Workspace packages export TypeScript source; Next must transpile them.
  transpilePackages: ["@gw2-tools/core", "@gw2-tools/db", "@gw2-tools/gw2-api"],
};

export default nextConfig;
