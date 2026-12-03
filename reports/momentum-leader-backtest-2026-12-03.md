# Momentum Leader (STRONG BUY) — backtest 2026-12-03

## Method
- Data: Yahoo daily, split/dividend-adjusted, ~6y (Dec 2020–Dec 2026). Universe: top 300 IDX by *current* market cap + IHSG.
- Signal at close of day t; entry at open t+1. Costs: 0.15% buy, 0.25% sell, slippage 0.10/0.25/0.50% per side by 20d traded value.
- One position per symbol at a time. Train 2021-06..2024-05 (rule selection), test 2024-06..2026-12 (holdout).
- Reproduce: `node scripts/momentum/fetch.js && node scripts/momentum/backtest.js && node scripts/momentum/final.js`.

## Rules (lib/engine/momentumLeader.js)
IHSG > MA50; 20d traded value ≥ Rp5B; 3M return − IHSG 3M return ≥ +15 pts; close > MA50 > MA200; volume ≥ 1.5× 20d avg;
trigger = close > 55d high (close in top 40% of range, day gain < 15%) OR green candle within 5% of 52w high with close > MA20 > MA50.
Exit: stop entry − 2×ATR14, else close < MA10, max 30 days.

## Results (net of costs)
| Set | Trades | Win % | Avg/trade | PF |
|---|---|---|---|---|
| Train 2021-06..2024-05 | 282 | 33.7 | +1.99% | 1.49 |
| Test 2024-06..2026-12 | 363 | 38.8 | +5.75% | 2.30 |
| 2022 / 2023 / 2024 / 2025 / 2026 | 132/111/123/207/79 | 33/34/29/44/38 | +1.1/+3.2/+1.0/+9.6/+0.7% | 1.26/1.85/1.22/3.15/1.15 |

Median trade is a loss (−2% to −4%); profit comes from a minority of large winners. Exit discipline is required.

## Rejected
- Existing BOW gates: ~5 trades/year across 300 stocks, negative average in 2022–2024.
- Mean reversion (RSI2 < 10 > MA200, loose BOW, MA20 pullback): negative in the test period.

## Limitations
- **Survivorship bias**: the universe is today's largest names, which favours momentum. Absolute returns are overstated.
- Random entries from the same filtered pool (regime + RS + same exits) earned +2.7% (train) / +3.8% (test). The breakout trigger beat it only in test. Most of the edge is regime + relative strength + trailing exit, not the trigger.
- Results depend heavily on 2025. 2024 and 2026 were near break-even.
- No delisted stocks, ARB/ARA lock-ups or suspension modelled. Trade-level stats, not portfolio equity.
- In `/api/scan`, only the bounded history-candidate set (≤72 symbols) is evaluated, so some leaders may be missed.

## Validation update (same day) — 70% win-rate search and unseen universe
Goal requested: ≥70% win rate. Requirement used: positive net expectancy too, otherwise a high win rate is meaningless.

**Momentum Leader on an unseen universe (IDX ranks 301–620, 321 symbols):** 283 trades, win 29.3%, avg +1.36%, PF 1.19.
Sub-periods: 2021-06..2022 −3.3%, 2023..2024-05 −4.4%, 2024-06..2025-06 −1.9%, 2025-07..2026 +4.5%. The edge seen in the top-300 is largely survivorship bias and the 2025 rally.

**70% win-rate candidates:**
- Wide-stop / small-target exits reach 75–85% win rate, but expectancy is ≤0 after costs (round trip ≈0.9–1.4%).
- Best found on top-300: trend (close > MA20 > MA50 > MA200) + RS ≥ +25 + breadth ≥55% and rising, target 1.5 ATR / stop 6 ATR / 60 days: 81% win, +2.2%/trade. **Rejected:** avg loss −24% (worst −60%), and on ranks 301–620 it lost −1.8%/trade (worst −76%).
- Broad grid, 1,782 configs (9 entries × liquidity × regime × RS × 11 exits), scored on 2 universes × 4 sub-periods: **no config was positive in all 8 cells; maximum 5/8.** No config met ≥70% win rate together with positive expectancy across cells.

**Conclusion:** with daily OHLCV technicals and IDX costs, no robust ≥70% win-rate strategy exists in this search space. More parameter search would only fit noise. Different information is needed (point-in-time index membership including delisted names, historical broker/foreign flow, fundamentals), plus forward paper-trading.
