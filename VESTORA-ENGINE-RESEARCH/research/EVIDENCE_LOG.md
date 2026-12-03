# EVIDENCE_LOG

Permanent log. Observation date for all entries: **2026-12-03** (Vestora data date "3 Desember 2026").
Access: unauthenticated public pages only, headless Chromium, ≤1 page / 2.5 s, no login, no challenge bypass.
Classes: VERIFIED · HIGH CONFIDENCE · HYPOTHESIS · UNKNOWN · INDEPENDENT (see governance/EVIDENCE_STANDARD.md).
Raw page captures were kept out of the repo (third-party content); numbers below are the minimum needed to re-test.

## Market mechanics

| ID | Feature | Observation (source page) | Formula reproduced | Class |
|---|---|---|---|---|
| E-001 | ARA/ARB limits | BBCA prev close 6175 (5950 −225): ARB 5250, ARA 7400, "33% of range". MPIX prev 175: ARB 149, ARA 236, "20%" (`/saham/BBCA`, `/saham/MPIX`) | ARA = floor_tick(P·(1+a)), a=35/25/20% by price band; ARB = ceil_tick(P·0.85); pos=(C−ARB)/(ARA−ARB) | VERIFIED (2 stocks, 3 bands) — `engines/core/idx.js` |
| E-002 | 52-week position | BBCA low 4740, high 8400, close 5950 → "Posisi 33%" (`/`) | (C−L)/(H−L)=33.06% | HIGH CONFIDENCE (1 obs) |
| E-005 | Support/resistance | "dihitung dari titik balik harga 260 hari terakhir", touch counts "2× SENTUH", distance % (`/saham/BBCA`) | swing pivots + clustering; rule not observable | HYPOTHESIS / impl INDEPENDENT |
| E-006 | Demand/supply zones | "Asal lonjakan harga", e.g. DEMAND 5393–5642 "2.2× ATR" (`/saham/BBCA`) | base candle before ≥k·ATR impulse | HYPOTHESIS |
| E-007 | Fibonacci | swing 4712 (20 Okt) → 6200 (2 Des): 0.5=5456, 0.618=5280, 0.786=5030 | L_r = H − r·(H−L) | HIGH CONFIDENCE (3 values, 1 swing) |
| E-008 | Daily move ATR | "rata-rata naik-turun hariannya sekitar Rp 200" | ATR(14) probable | HYPOTHESIS |
| E-010 | Break-even | buy 8925, 100 lot, fee 0.15/0.25 → theoretical 8961, placeable 8975, +2 ticks, +0.56%; buy fee 133,875; outlay 89,383,875; sell fee 224,375; proceeds 89,525,625; surplus 141,750 (`/tools/valuasi-wajar` → Harga impas) | P·(1+fb)/(1−fs), ceil to tick | HIGH CONFIDENCE (8 numbers, 1 case) |

## Fundamentals

| ID | Feature | Observation | Interpretation | Class |
|---|---|---|---|---|
| E-012 | Bank DER | BBCA DER "—", "Tidak berlaku untuk bank" | DER suppressed for banks | VERIFIED (behaviour) |
| E-013 | Health score | "Sembilan kriteria Piotroski, dihitung ulang dari laporan keuangan … yang sudah TERBIT pada 3 Desember 2026"; report used "Q2 2026-06-30 · terbit 2026-07-28" | PIT Piotroski; exact variant (annual vs TTM) UNKNOWN | HIGH CONFIDENCE (method), UNKNOWN (variant) |
| E-014 | Sector-relative | BBCA PE 12.6 vs median 8.4 "+50%"; PBV 2.70 vs 0.77 "+251%"; ROE 21.8 vs 5.1 "+332%"; dividend yield vs median 0.0% "tidak bisa dibandingkan"; "2 dari 3 ukuran" | premium = v/median − 1; null when median ≤ 0 | VERIFIED (within display rounding) |
| E-015 | Historical band | PE now 12.5, mean 22.7, "−1.8σ", +2σ 33.9, −2σ 11.4, "lower than 3% of history" (2021–2026) | z=(x−μ)/σ, σ=(33.9−22.7)/2=5.6 ⇒ z=−1.82 | HIGH CONFIDENCE |
| E-016 | Negative PE | screener shows "−338,7×", "−1.904,2×" | PE kept signed for losses | VERIFIED (behaviour) |
| E-017 | Comparison metrics | `/banding`: PE TTM, PBV, ROE TTM, ROA TTM, DER, div yield, revenue growth, profit growth, 20D value; sector median column | — | VERIFIED (inventory) |

## Valuation calculator (client-side, "tidak ada angka … dikirim ke server")

Defaults for BBCA: P 5950, EPS 472, BVPS 2201, DPS 315, g 10.5%, r 11%, gT 4%; weights Graham 25 / DCF 35 / Lynch 20 / Gordon 20.
28 controlled cases (one input changed at a time + boundary cases) recorded in `engines/test/reference.test.js` (`CASES`). All reproduce to Rp 1.

| ID | Method | Formula | Evidence | Class |
|---|---|---|---|---|
| E-020 | Graham | √(22.5·EPS·BVPS); invalid if EPS≤0 or BVPS≤0 | 4835 (default), 7037 (EPS 1000), "—" for BVPS −100 | VERIFIED |
| E-021 | DCF 2 tahap | 0.85·[Σ₁⁵ EPS(1+g)ᵗ/(1+r)ᵗ + EPS(1+g)⁵(1+gT)/(r−gT)/(1+r)⁵]; invalid if EPS≤0 or r≤gT | ratio obs/model = 0.8500±0.0001 over 12 cases + both 5×5 sensitivity grids (gT 4% and 2%); no cap on g (g=20% uncapped), no sanity cap near r≈gT (436,979 at gT 10.9%) | VERIFIED |
| E-022 | Peter Lynch | EPS·clamp(g% + DY%, 8, 25), DY = DPS/P·100 (0 when P=0) | 7455=472·15.79; 4956 at DPS 0; 11800 = cap 25; 3776 = floor 8; 11328 at g 24 | VERIFIED |
| E-023 | Gordon (DDM) | DPS(1+gD)/(r−gD), gD = min(g/2, 6%), ignores gT; invalid if DPS≤0 or r≤gD | 5766 (gD 5.25%), 4056 (g 6), 6678 (g 20 → 6%), 4174 (g 20, r 14 → 6% not r−5%), 1030 (g −30 → −15%, no floor) | VERIFIED |
| E-024 | Blend | Σ wᵢ·round(Vᵢ) / Σ wᵢ over valid methods ("dikeluarkan dari rata-rata — bukan dihitung sebagai nol"); MoS = 1 − P/V | 6166 only reproduced when per-method values are rounded first (unrounded gives 6165.3) | VERIFIED |
| E-025 | Sensitivity | rows r ∈ {9..13}%, cols g ∈ {6,8,10,12,14}%, independent of the g input | 50 cells reproduced | VERIFIED |

## Stock page / score

| ID | Observation | Class |
|---|---|---|
| E-080 | "SKOR VESTORA 58/100 NETRAL · Fundamental 54 · Teknikal 63 · Kelengkapan data 92 · Dari 11 komponen". Drivers up: ROE TTM, Piotroski, net asing 20h; down: PBV vs sektor median, ROA TTM, profit growth YoY. "1 komponen tidak dinilai … (DER). Bobotnya hangus, bukan dihitung nol." MPIX: 57 (59/55), completeness 90. | VERIFIED (inventory); weights UNKNOWN |
| E-081 | Screener (score, rating) pairs: 30 Lemah, 32 L, 35 L, 36 L, 39 L, 41 L, 45 Netral, 46 N, 47 N, 53 N, 54 N, 58 N, 60 N, 61 N, 62 N (BBRI), 62 Baik (TLKM), 64 B, 68 B, 72 B | data for H-12 |
| E-122 | BBCA fair value Rp 3,852 (−35.26%), "Metode: per_sektor + pbv_sektor"; MPIX Rp 139, "pbv_sektor" | potential = FV/P − 1 VERIFIED; combination UNKNOWN (U-01) |
| E-061 | "AKUMULASI BANDAR +52,89% · net 5 broker · dari nilai transaksi"; "ASING −27,15% net asing"; "RITEL +43,69% net ritel" | definitions HYPOTHESIS (H-10) |
| E-030 | `/api/v1/korelasi?tickers=BBCA,BBRI,BMRI&hari=90` → r matrix (0.743, 0.693, 0.891), n=64, window 2026-09-04..2026-12-03; page: "Korelasi Pearson atas return harian penutupan yang disesuaikan, 90 hari kalender" | HIGH CONFIDENCE (definition stated; not recomputed: no price data) |

## Signals, calls, backtest

| ID | Observation | Class |
|---|---|---|
| E-050 | `/sinyal` presets: Reaktif Stoch 5·3·3 RSI 9; Standar Stoch 14·1·3 RSI 14 (fast %K); Halus Stoch 21·5·5 RSI 21; MACD 12·26·9 | VERIFIED (parameters) |
| E-051 | Divergence card: "Harga low 1.130 → 615, RSI(14) berlawanan arah"; "Belum terkonfirmasi: penutupan belum melewati candle swing" | HIGH CONFIDENCE (definition) |
| E-052 | Breakout tab: "menembus penutupan tertinggi 60 hari"; or "menembus resisten swing"; volume multiple (2.9×…); only stocks with avg value > Rp 1 B/day | HIGH CONFIDENCE |
| E-053 | Event study: 2021–2026, 314 liquid stocks, horizon 5/10/20; "Masuk di pembukaan hari bursa sesudah sinyal, dihitung sampai penutupan hari ke-10"; base rate "hari biasa" (up 42.6% / down 50.0%); conditional by MA50 side; disclosure of survivorship | HIGH CONFIDENCE (method) |
| E-131 | Fast-trading filter: daily range ≥ 3%, one tick ≤ 0.2% of price | VERIFIED (stated rule) |
| E-070 | Backtest lab (Pro): rules "Momentum harga" and "Pemilihan acak (pembanding)"; start/end; OOS split date; max positions 5/10/20; momentum period; ARB/ARA constraints; fees 0.15/0.25; no fundamentals used; delisted stocks excluded (disclosed) | VERIFIED (inventory); outputs not observed (login) |
| E-090 | Pilihan Vesta tracking: entry only when price touches buy area, filled at the top of the area; pending calls stop tracking after 60 sessions; 899 calls, 80 pending, 43 open, 333 TP + 124 trailing + 129 BEP vs 190 SL → "76% menang/terlindungi" (586/776=75.5%). Homepage: 64.5% = 265 TP / 411 | VERIFIED (arithmetic) |
| E-091 | Pilihan tabs: Breakout, Akumulasi, Distribusi, Untung vs rugi, Transaksi jumbo, Ritel vs asing; chart patterns (ascending triangle, bull flag, double bottom/top, rising wedge, shooting star) with TP | inventory; algorithms UNKNOWN (U-08) |

## Broker, forensic, infrastructure

| ID | Observation | Class |
|---|---|---|
| E-060 | `/broker`: up to 6 members, windows 1/3/5/10/20/30 sessions, net (buy − sell) because gross ranks liquid names on both sides; "Asing dan domestik menandai pemilik anggota bursanya, bukan kebangsaan uang" | VERIFIED (stated method) |
| E-100 | `/red-flag` families: trading halted (112), HSC concentrated ownership (383), organised-trading resemblance "x dari 8 pola" (138), small real free float (108), unreadable holders (85), holder surge on price fall (58), closed cross-issuer holders (83); custodial accounts excluded by default | inventory |
| E-101 | BBCA holders 365,573 → 808,353 (2.2×) while price −47.31% | arithmetic VERIFIED (2.211×) |
| E-102 | CANI: public 16.9%, unidentified 8.1% → "±8,8%" real free float | arithmetic VERIFIED |
| E-103 | Organised-trading sub-patterns named: rally % in short time, trading halt during rally, ≥55–66% of yearly value in 10 sessions, ≥70–93% of rally net buy from two brokers, consecutive ARA days, drawdown from peak | partial inventory |
| E-110 | Vesta AI: claims it calls `get_fundamentals()`, `get_stock_price()`, `get_financial_ratios()` against "D1"; quota by plan; login required | claim only (not tested) |
| E-120 | Stack: Next.js app router (RSC `?_rsc=` prefetch), Cloudflare (insights beacon, bot-challenge script), JSON under `/api/v1/*` with `{data, meta:{asOf, stale}}`; "Cloudflare D1" stated on homepage; `/status` jobs: Ingest harian 10:00 UTC, indeks-harian 10:21, statistik 10:30, backfill-broker 11:00 (~20k rows), recompute metrics 11:08, compute-ratings 11:30, aksi-korporasi 00:03, backfill every 2 h; dead-letter queue 39,477 msgs; 95% run success / 30 d | VERIFIED (observed); queue tech HYPOTHESIS |
| E-121 | Coverage: 955 issuers, 27,741 PIT reports (957 issuers), 626,609 line items, 2.4 M intraday bars; intraday 60-min bars are raw (not adjusted) and not used in metrics; daily prices adjusted for corporate actions | VERIFIED (stated) |
| E-130 | Running trade: feed = last 100 trades exchange-wide per minute; "receh" ≤ 1 lot; "jumbo" | VERIFIED (stated) |

## User-supplied references

| ID | Observation | Class |
|---|---|---|
| E-140 | Screenshot (Threads post by a third-party account, shared by the user 2026-12-03): BUMI trade flow by price, 27 Nov 2026, levels 131–141 with S.Freq/S.Lot/B.Lot/B.Freq/T.Lot; at 138: 9,688 seller-initiated trades, 9,524,990 lots, total 13,859,594 lots; totals S 15,506,745 / B 26,332,732 / T 41,839,477; poster claims price later rose to 150 and a similar setup near 190 preceded a move to 230. | Data: transcribed into a test fixture, totals reconcile exactly. Claim of predictive value: anecdote, UNVERIFIED — needs event study (task Q-05). Implementation `engines/bandarmology/priceFlow.js` is INDEPENDENT. |
