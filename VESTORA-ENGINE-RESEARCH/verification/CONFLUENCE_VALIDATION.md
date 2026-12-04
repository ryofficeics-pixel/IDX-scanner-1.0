# Research confluence — validation (2026-12-03)

Module: `lib/engine/researchConfluence.js` (uses `engines/`). Script: `node scripts/validateConfluence.js 100 2025-01-01` (data cached in `.replay-cache/`, gitignored).

Setup: 97 of the 100 most liquid IDX names today (Yahoo daily, 5y), every session from bar 260 on, liquidity floor Rp 1 B/day for all buckets.
Trade per event: buy next open (skipped if locked at ARA), stop & TP1 from the plan built at the signal close, max 10 sessions, stop before target, fees 0.15% + 0.25%.
Development < 2025-01-01 ≤ holdout.

| Bucket | Dev n | Dev avg/trade | Dev PF | Holdout n | Holdout avg/trade | Holdout PF |
|---|---|---|---|---|---|---|
| All (base) | 33,495 | −0.53% | 0.79 | 35,085 | −0.75% | 0.79 |
| Grade A (score ≥70, no veto) | 4,232 | −0.18% | 0.94 | 4,427 | **+0.60%** | **1.15** |
| Grade B | 1,934 | −0.76% | 0.73 | 1,646 | +0.15% | 1.04 |
| Grade C | 27,329 | −0.57% | 0.77 | 29,012 | −1.00% | 0.72 |
| Any veto | 22,893 | −0.59% | 0.76 | 24,244 | −1.05% | 0.71 |
| No veto | 10,602 | −0.40% | 0.85 | 10,841 | −0.06% | 0.98 |

Component findings (both periods): downtrend (price<MA50<MA200) and resistance <1.5R away are worse than base → kept as vetoes. Bearish RSI divergence and RSI>85 were BETTER than base → demoted to warnings (matches Vestora's own /sinyal finding that overbought RSI does not predict declines). RSI 50–75 zone and pre-bar volatility contraction under-performed → removed from the score. 60-day breakout with volume was the strongest single component.

Honest limits:
- Grade A improves expectancy vs base in both periods (+0.35 pp dev, +1.35 pp holdout) but is still negative in dev: it is a **filter on top of the core signal**, not a stand-alone strategy.
- Component choice looked at per-component results of both periods, so the holdout is not perfectly clean; next check must use data after 2026-12-03.
- Survivorship bias: universe = today's liquid names.
- The core intraday engine could not be replayed together with confluence (needs historical intraday); effect on actual STRONG_BUY hit rate is not yet measured. Track `researchAdjustment` outcomes live.
- Broker big-distribution veto and flow notes are not validated (no historical broker data).

Integration rule (`RESEARCH_CONFLUENCE=gate`, default): STRONG_BUY + any veto or grade C → BUY (reason in warnings); BUY + grade A + R:R ≥ 2 + risk not HIGH + data quality ≥ 80 + confidence ≥ 65 → STRONG_BUY. WATCH/HOLD are never promoted; core buy gates are never bypassed. `annotate` = plan/grade only; `off` = disabled.
