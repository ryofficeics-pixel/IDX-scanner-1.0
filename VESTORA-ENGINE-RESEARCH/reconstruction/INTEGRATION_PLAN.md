# Architecture & screener integration plan

Covers SYSTEM_ARCHITECTURE / API_SPECIFICATION / INTEGRATION_PLAN / DEPENDENCY_MAP. **Status: design only — no production code changed** (only `package.json` script `test:engines` and `scripts/check.js` syntax-check list were extended).

## Module map
```
engines/core        idx.js (tick, lots, ARA/ARB PIT, fees, break-even)   stats.js
engines/technical   indicators.js  ← core
engines/fundamental statements.js (PIT, TTM, ratios, Piotroski)  relative.js ← core/stats
engines/valuation   intrinsic.js
engines/bandarmology broker.js  priceFlow.js ← core/stats
engines/quant       strategies.js ← technical, core/stats
engines/scoring     composite.js
engines/signals     callTracker.js
engines/forensic    redflags.js
engines/backtest    engine.js metrics.js ← core
engines/ai          tools.js ← fundamental, valuation, technical (+ caller data adapter)
```
No module performs I/O; all are pure functions on documented contracts → safe to import from Vercel functions.

## Mapping to the existing screener (`lib/`)
| Existing | Engine | Integration step | Risk |
|---|---|---|---|
| `lib/engine/bandar.js` (IPOT summary) | `bandarmology/broker.js` | adapter: IPOT `summary.buyers/sellers` → rows; add multi-day streak/rotation in `/api/enrich` only | low (enrich path is non-core) |
| `lib/engine/indicators.js` (`technicalindicators`) | `technical/indicators.js` | keep existing; use new module only for levels/zones/divergence/fib in detail view | low |
| `lib/engine/riskEngine.js` | `core/idx` (ARA/ARB, break-even, lots) | replace hardcoded limit logic only after parity tests on recorded scans | medium |
| scan output | `scoring/composite`, `valuation` | add optional `research` block to `/api/enrich`, never to core gates (README rule: external/aux data must not change score/gates) | low |
| `scripts/*Backtest*.js` | `backtest/engine.js` | new script `scripts/engineBacktest.js` running momentum vs random with IS/OOS | none (offline) |
| none | `fundamental/*` | needs a PIT financial-report provider (IDX XBRL) — new provider + storage (Supabase already used for flow upload) | medium (new data) |

## Proposed API additions (not implemented)
- `GET /api/research/valuation?symbol=&g=&r=&gT=` → `blend()` output + provenance.
- `GET /api/research/levels?symbol=` → levels, zones, fib, 52W, ARA/ARB.
- `GET /api/research/flow?symbol=&days=` → broker aggregate, topNetShare series, streak, rotation, price-flow absorption.
All read-only, same auth/rate-limit wrappers as existing `lib/utils/security.js`.

## Gate before implementation
1. Owner approves this plan. 2. Regression: `npm test` (86 api tests) + `npm run test:engines` green. 3. New endpoints behind a flag. 4. Recorded-scan parity test for any change touching `riskEngine`.
