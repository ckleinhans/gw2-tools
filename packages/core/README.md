# @gw2-tools/core

Pure calculation logic for GW2 Tools: the craft solver, Trading Post fees,
forge/salvage/container expected value, currency conversion, and
spread/delta/ranking math. **No DB, no network, no I/O** — callers
(worker materialization, web request handlers) build a `Catalog` snapshot
and optional `UserContext`, and core returns exact results with breakdowns.

## Money and rounding policy

- Money is **integer copper** (`bigint`; 1g = 100s = 10,000c). Convert at
  DB/JSON boundaries with `copperFromNumber` / `copperToNumber` (the latter
  throws rather than losing precision).
- Non-integer quantities (per-unit cost of a multi-output recipe, salvage
  averages, exchange rates) are **exact `Rational`s** (bigint
  numerator/denominator, normalized). Nothing rounds mid-calculation.
- DB `double precision` averages and API `coins_per_gem` enter via
  `rationalFromDecimal`, which reads the decimal as written (`0.9` = 9/10),
  not the binary float expansion.
- The single presentation-boundary rounding is **half up** to integer
  copper (`roundCopper`, `formatRationalCopper`).
- TP fees are the game's two separate integer charges: **5% listing fee**
  and **10% exchange fee, each rounded up** to the next copper, minimum 1c
  on a positive price. `netProceeds(price)` is exact; `netProceedsExact`
  (85/100 of price) exists for aggregate EV comparisons. Note net proceeds
  are not monotone in price (100c nets 85c, 101c nets 84c) because of fee
  rounding; `priceForNetProceeds` accounts for that.
- Buy-order acquisition costs highest buy order **+ 1c**; listing prices
  undercut the lowest sell listing by **1c** (original behavior). Absent or
  zero quotes are `null`, never NaN — zero-price cold starts are infeasible
  branches with reasons, not crashes.

## API tour

- **Solver** (`solver.ts`): `createSolver(catalog, user?, options?)` with
  `unitCost(itemId)` (memoized cheapest per-unit cost across buy / craft /
  forge / vendor, all recipes per item competing, cycle branches
  infeasible, every alternative reported), `solveAll(ids)`, and
  `quantity(itemId, n)` (consumes owned items/currencies first, batch
  rounding, aggregated shopping list + craft steps). User context gates
  locked recipes and discipline rating and supplies currency opportunity
  costs; absent context means anonymous/unrestricted.
- **EV** (`ev.ts`): `forgeExpectedValue` (chance outcome tables, reports
  probability mass), `gambleEconomics` (expected attempts / net cost to
  obtain a target), `salvageExpectedValue` (kit cost per use exact),
  `containerExpectedValue`. Unpriced drops are reported in `unpriced`,
  never silently zeroed. Output valuation is caller-supplied
  (`sellValue` / solver unit cost), keeping profit-if-sold vs
  profit-if-used explicit.
- **Currency** (`currency.ts`): gem quotes in both directions
  (`gemsToCoins`, `coinsToGems`, `gemExchangeSpread` — the rate is
  quantity-dependent, so quotes carry their size) and
  `valueCurrencies` / `currencyValuesFromEdges`, which price account
  currencies (karma, laurels, spirit shards) by their best conversion
  route, following chains with cycle safety, to feed
  `UserContext.currencyValues`.
- **Market** (`market.ts`): `spread` (flip profit/ROI/relists/per-day),
  `delta` (absolute/percent/combo movement vs history), `craftProfit`,
  `rankByMetric` (deterministic top-N for front-page materialization).
- **Money/format** (`money.ts`, `rational.ts`): copper splitting and
  `formatCopper` (`1g 02s 03c`), fee functions, exact rational arithmetic.

## Fidelity

Hand-computed fixtures (worked in test comments) plus invariant tests:
solver cost never exceeds direct buy when buying is allowed, cost is
monotonic in ingredient prices, fees/net bounds, cycle and zero-price
suites. No reference oracle is used. Intentional differences from the original
float math are logged in `README.md`.
