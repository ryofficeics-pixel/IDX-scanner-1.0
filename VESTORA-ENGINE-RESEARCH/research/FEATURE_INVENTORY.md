# Feature inventory

Status: **O** observed publicly · **E** experimented · **R** reconstructed in `engines/` · **L** login/Pro required · **–** not attempted.

| # | Feature | Inputs → outputs (observed) | Status | Engine |
|---|---|---|---|---|
| 1 | Stock header limits | prev close → ARA/ARB, position in range | O R (VERIFIED) | core/idx |
| 2 | Vestora score | 11 components → overall, fundamental, technical, completeness, drivers | O, R as INDEPENDENT | scoring/composite |
| 3 | Fair value (stock page) | sector PE/PBV medians → FV, potential | O; combination UNKNOWN | valuation.sectorRelative (INDEPENDENT) |
| 4 | Sector "murah atau mahal" | metric vs sector median → premium % | O R (VERIFIED) | fundamental/relative |
| 5 | Historical valuation bands | PE/PBV 2021–2026 → mean ±1/2σ, z, percentile | O R | fundamental/relative |
| 6 | Levels & patterns | 260d pivots → S/R w/ touches, demand/supply zones (×ATR), trendline, CHoCH, Fibonacci | O R (Fib HIGH; rest INDEPENDENT) | technical/indicators |
| 7 | Flow strip | broker summary → bandar % (net 5), asing %, ritel % | O; HYPOTHESIS | bandarmology/broker |
| 8 | Metrics tab | PE, PBV, ROE, ROA, DER, EV/EBITDA, current ratio, EPS, yield, growth, returns 1W/1M/YTD, mcap, 20D value, net foreign 20D, RSI | O R | fundamental/statements |
| 9 | Analyst consensus | external provider target prices, EPS estimates | O; not reconstructed (data licence) | – |
| 10 | Running trade | last 100 trades/min exchange-wide → receh/jumbo, foreign share, top buyer/seller | O; not reconstructed (needs live feed) | – |
| 11 | Screener | sector, conglomerate, index, PE/PBV/ROE/yield/value/net foreign filters, tabs (gainer/loser, asing, ritel, breakout, beli terpusat), unknown metric ⇒ filtered out | O R (filter semantics) | quant + fundamental |
| 12 | Pilihan Vesta | tabs Breakout/Akumulasi/Distribusi/Untung vs rugi/Transaksi jumbo/Ritel vs asing; entry area, TP, SL; AI narrative; track record | O R (tracking rules) | signals/callTracker |
| 13 | Sinyal teknikal | 8 signals × 3 presets × 3 horizons, base-rate comparison, MA50 regime | O R | quant.eventStudy |
| 14 | Backtest lab | momentum vs random, OOS split, 5/10/20 positions, fees, ARA/ARB | O L; R | backtest/engine |
| 15 | Valuation calculator | 7 inputs + 4 weights → 4 methods, blend, 5×5 grid | O E R (VERIFIED, 28 cases) | valuation/intrinsic |
| 16 | Break-even calculator | price, lots, fees → tick-rounded BE | O E R | core/idx |
| 17 | Health calculator | Piotroski 9 on PIT reports | O R (standard Piotroski) | fundamental/statements |
| 18 | Dividend / avg price / rights-issue calculators | – | O (names only) | – (trivial; not prioritised) |
| 19 | Compare | ≤6 tickers, sector median column, Pearson correlation 60/90/180d | O R | core/stats.correlationMatrix |
| 20 | Heatmap | 11 sectors, cap-weighted size, mean member change colour; 1H/1M/1B/YTD | O | – (aggregation trivial) |
| 21 | Broker monitor | ≤6 members, 1–30 session windows, net per issuer | O R | bandarmology/broker |
| 22 | Red flags / forensics | 7 flag families, "x dari 8 pola", priority score | O R (partial) | forensic/redflags |
| 23 | Corporate-action calendar | cum/ex/recording/payment, yield estimate | O | data-engine schema |
| 24 | Vesta AI | NL question → tool calls → cited answer | L | ai/tools (INDEPENDENT) |
| 25 | Data status | job runs, row counts, DLQ | O | data-engine design |
