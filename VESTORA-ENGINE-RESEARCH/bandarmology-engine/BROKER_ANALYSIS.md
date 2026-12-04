# Bandarmology engine

Code: `engines/bandarmology/broker.js`. Covers BROKER_ANALYSIS / ACCUMULATION_LOGIC / FLOW_ANALYSIS / IMPLEMENTATION.

Raw data: daily broker summary per stock: broker code, buy value/volume, sell value/volume; session total value. Member ownership class (foreign/domestic) table.

| Function | Definition | Status |
|---|---|---|
| `aggregate` | per broker over window: buy/sell value & volume, net, avg buy = buyValue/buyVolume, avg sell, active days | INDEPENDENT |
| `topNetShare(n)` | (Σ top-n net buyers − Σ top-n |net sellers|) / total value | H-10 for Vestora "net 5 broker" |
| `buyConcentration(k)` | top-k gross buy value / total buy value | INDEPENDENT ("beli terpusat" proxy) |
| `netBuyHHI` | Σ (net-buy share)² among net buyers | INDEPENDENT |
| `groupFlow(classify)` | net by member class ÷ total value | foreign % on Vestora = same shape (E-061) |
| `dailySeries`, `streak` | per-day share, trailing accumulation/distribution days | INDEPENDENT |
| `rotation(k)` | mean Jaccard of consecutive days' top-k buyer sets | INDEPENDENT |
| `phase` | accumulation ≥5%, big ≥15%; with price change ±2% → markup / quiet accumulation / markdown / quiet distribution | same thresholds as `lib/engine/bandar.js` |
| `buyerCostBasis` | close vs top buyers' VWAP | INDEPENDENT |
| `valueAnomaly` | z of log value vs prior 20 sessions | INDEPENDENT |

Windows: 1, 3, 5, 10, 20, 30 sessions (Vestora broker monitor, E-060).

False-positive risks: crossing/negotiated trades, one broker = many clients, retail brokers aggregating thousands of accounts (XL, YP, CC…), foreign label ≠ foreign money, thin stocks where one trade dominates, IPOT rounding of values. Always pair with liquidity filters (Vestora uses avg value > Rp 1 B for its tabs) and price confirmation.
