import { defineConfig } from "vitest/config";

// pglite (WASM Postgres) first-init is slow; migration tests need headroom.
export default defineConfig({ test: { testTimeout: 60_000 } });
