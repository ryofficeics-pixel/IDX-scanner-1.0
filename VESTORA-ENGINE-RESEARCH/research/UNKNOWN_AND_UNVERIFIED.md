# Unknown & unverified — research task list

| ID | Question | Current state | Needed to resolve |
|---|---|---|---|
| U-01 | How "per_sektor + pbv_sektor" combine into BBCA FV Rp 3,852 | EPS·medPE ≈ 472·8.4 = 3,965; BVPS·medPBV ≈ 2,201·0.77 = 1,695; neither mean (2,830), geometric mean (2,592) nor either leg matches; implied weight 0.95 on PE leg. Unrounded medians unknown. | ≥5 stocks with FV + exact medians (FV "Detail valuasi" panel did not render in headless capture) |
| U-02 | Score component weights and mappings (11 comps) | names partly known (ROE TTM, Piotroski, net foreign 20d, PBV vs median, ROA TTM, profit growth YoY, DER…) | many (score, component) pairs; Detail panel per stock |
| U-03 | Minimum members for sector median | "Sektor yang anggotanya terlalu sedikit tidak punya median" | small-sector observations |
| U-04 | S/R clustering, zone and trendline rules | outputs only | ≥10 stocks with OHLC to fit |
| U-05 | Exact "net 5 broker" denominator/numerator | HYPOTHESIS H-10 | broker summary for 1 stock-day + the displayed % |
| U-06 | Retail vs institution broker classification ("ZP (Institusi)", "YP (Ritel)" in marketing sample) | unknown list | broker labels across pages |
| U-07 | Historic ARB regime dates (2020–2025) | from memory of IDX announcements, unverified | IDX circulars (Kep-Direksi) |
| U-08 | Chart-pattern detection (triangles, flags, double bottom/top, wedges) and pattern TPs | outputs only | many examples with OHLC |
| U-09 | Vesta AI tool behaviour, grounding, numeric accuracy | L — login | account (owner decision), test question set |
| U-10 | Backtest lab outputs (equity, CAGR, Sharpe) | L — Pro | account; then replicate with `backtest/engine.js` on same params |
| U-11 | Data providers | claims IDX/issuer disclosure; valuation history and consensus from unnamed "pihak ketiga" | not resolvable from outside |
| U-12 | Full list of the 8 organised-trading patterns and forensic priority score (91, 86…) | 6 named | more forensic cards |
| U-13 | Rating rule: BBRI 62 = Netral vs TLKM 62 = Baik | H-12 | unrounded scores or more pairs |
| U-14 | Completeness metric (92 with 1/11 missing; MPIX 90) | likely weight-based (H-13) | Detail panel |

## Hypotheses

| ID | Statement | Evidence | Decisive test |
|---|---|---|---|
| H-10 | Bandar % = (Σ top-5 net buy − Σ top-5 net sell)/total value | common IDX definition; existing `lib/engine/bandar.js` | U-05 |
| H-11 | Overall score = mean(fundamental, technical) | 58 ≈ (54+63)/2, 57 = (59+55)/2 | 5 more stocks |
| H-12 | Ratings: Baik ≥ ~62, Lemah < ~44 on unrounded score | E-081 | U-13 |
| H-13 | Completeness = available component weight / total | 1 missing → 92 not 90.9 | U-14 |
| H-14 | Pipeline: Cloudflare Workers + D1 + Queues (DLQ) | `/status` wording, homepage | not needed for reconstruction |
