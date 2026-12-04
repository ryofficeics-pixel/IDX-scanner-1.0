# Backtest engine

Code: `engines/backtest/engine.js`, `engines/backtest/metrics.js`. Covers METHODOLOGY / PERFORMANCE_METRICS / BIAS_PREVENTION / IMPLEMENTATION.

## Simulation loop (per session d)
1. Force-close symbols whose data ended before d (delisting) at last close × `delistRecovery`.
2. Execute orders decided at d−1 close at d open: sells first, then buys (equal slots of equity / maxPositions).
3. Fills: price = open ± slippage, snapped to tick (buy up, sell down), clamped to [ARB, ARA] of prev close with point-in-time ARB regime; buy blocked if low ≥ ARA (locked limit-up), sell blocked if high ≤ ARB; size ≤ `maxParticipation` × session volume, whole lots.
4. Stops/targets on daily bars; gap through stop fills at open; stop checked before target.
5. Mark-to-market at close (suspended symbols keep last close).
6. Every `rebalanceEvery` sessions call `strategy(ctx)`; `ctx.history(s)` returns bars up to d only.

Costs: buy 0.15%, sell 0.25% (incl. 0.1% final tax) [Vestora default, E-070]; slippage 10 bps default.

## Metrics
Total return, CAGR (242 sessions/yr, configurable), max drawdown & longest drawdown, volatility, Sharpe, Sortino (downside deviation, rf configurable), Calmar, trades, win rate, profit factor, expectancy, avg win/loss, avg holding sessions; beta/alpha vs benchmark curve.

## Bias prevention
| Bias | Control |
|---|---|
| Look-ahead | decision on closed bars, fill next open; test mutates future bars and asserts identical past equity |
| Fundamental look-ahead | `availableAsOf(published_at)` for any fundamental factor |
| Survivorship | delisted symbols must stay in `bars`; `universe(date)` for PIT membership; random-baseline control with the same universe |
| Data leakage in tuning | `oosStart` split reported separately; `walkForward` selects params on train only, aggregates test only |
| Unrealistic fills | ARA/ARB locks, tick grid, lots, participation cap, fees, slippage |
| Overfitting | small grids, compare to `randomStrategy` (seeded), report all windows |

Known simplifications: no intraday path (stop vs target ordering is conservative), partial fills only logged, no pre-opening auction modelling, no trading-halt calendar beyond missing bars, IDX holiday calendar comes from the data (or `calendar` option; repo has `data/idx-holidays.json`).
