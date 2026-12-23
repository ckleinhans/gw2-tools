/**
 * @gw2-tools/core — pure calculation logic: craft solver, TP fees,
 * forge/salvage/container expected value, currency conversion, and
 * spread/delta/ranking math. No DB, no network, no I/O.
 *
 * Money is integer copper (bigint); non-integer quantities are exact
 * Rationals and round only at the presentation boundary. See README.md
 * in this package for the API tour and rounding policy.
 */
export * from "./rational.js";
export * from "./money.js";
export * from "./types.js";
export * from "./solver.js";
export * from "./ev.js";
export * from "./currency.js";
export * from "./market.js";
export * from "./precursor-sim.js";
export * from "./yields.js";
