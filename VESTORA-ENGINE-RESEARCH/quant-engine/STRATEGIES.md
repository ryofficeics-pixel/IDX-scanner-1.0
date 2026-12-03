# Quant strategy engine

Code: `engines/quant/strategies.js`, indicators in `engines/technical/indicators.js`. All INDEPENDENT; parameters marked [V] are Vestora-observed.
Timeframe: daily, decision at session close t, execution at open t+1.

| # | Strategy | Definition | Entry | Exit / risk | Regime dependency | Failure modes |
|---|---|---|---|---|---|---|
| 1 | Momentum | Cₜ/Cₜ₋ₙ − 1, n=60 default (period selectable [V]) | top-N by momentum, avg value ≥ Rp 1 B [V] | rebalance every k sessions; optional SL/TP | works in trending regimes | crash reversals, illiquid squeezes |
| 2 | Relative strength | (1+r_stock)/(1+r_IHSG) − 1 | RS rank top decile | RS falls below median | needs benchmark | sector concentration |
| 3 | Trend following | C>MA50>MA200 = up | state change to up | close < MA50 | sideways chop | whipsaw |
| 4 | Mean reversion | z=(C−SMA20)/σ20, RSI(2) | z ≤ −2 and RSI2<10 in uptrend | z ≥ 0 or 5 sessions | ranging markets | falling knives in downtrends |
| 5 | Breakout | C > max close of prior 60 [V] with volume ≥ 1.5× avg20 | next open | close back below level; ATR stop | rising breadth | false breakouts, ARA lock prevents fill |
| 6 | Volume expansion | V/avg20 ≥ 2 | with price confirmation | — | — | news spikes |
| 7 | Volatility contraction | ATR% percentile in its own 120d history | percentile ≤ 20% then breakout | — | — | dead stocks |
| 8 | Accumulation | broker topNetShare ≥ 5% for ≥3 sessions, price flat ("quiet accumulation") | confirmation by breakout | distribution flip | — | crossing trades, retail-broker noise |
| 9 | Price-level absorption | seller-initiated lots at one price ≥3× median level & ≥20% of all sells (E-140) | hold of level next sessions | close below level | — | anecdotal; untested |
| 10 | Multi-factor rank | winsorised z-scores, weights renormalised for missing | top-N | rebalance | — | factor crowding |

Risk: `positionSize` = equity·risk%/(entry−stop), whole lots; `opportunity` = reward/risk with ATR% penalty.

Evaluation: every signal must pass `eventStudy` (entry next open, exit close t+h [V], compare to base rate [V], two-proportion z; note overlapping windows inflate z) and a walk-forward backtest before it may drive a label. Vestora's own published record (E-053) shows most classic oscillator signals do NOT beat the base rate on IDX 2021–2026 — expect the same.
