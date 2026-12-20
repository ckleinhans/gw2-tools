import path from "node:path";
import { defineConfig } from "vitest/config";

// pglite (WASM Postgres) first-init is slow; route tests need headroom.
export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(__dirname, "src") },
  },
  oxc: { jsx: { runtime: "automatic" } },
  test: { testTimeout: 60_000, hookTimeout: 60_000 },
});
