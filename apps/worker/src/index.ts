/**
 * Worker entrypoint. Ingestion and compute jobs land here in later
 * components; for now it only proves the scaffold runs as a daemon.
 */
console.log("gw2-tools worker starting (scaffold)");

// Stay alive like the long-running job runner this becomes; exit cleanly
// on SIGTERM/SIGINT so Docker stop does not need to SIGKILL.
const keepAlive = setInterval(() => {}, 60_000);
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    console.log(`gw2-tools worker received ${signal}, shutting down`);
    clearInterval(keepAlive);
    process.exit(0);
  });
}
