# Fundamental engine — formulas, financial health, sector model

Code: `engines/fundamental/statements.js`, `engines/fundamental/relative.js`. Covers FORMULAS / FINANCIAL_HEALTH / IMPLEMENTATION.

## Point-in-time rules
- A report is usable on date D only if `published_at ≤ D` (Vestora: "tanggal terbit laporan resmi", E-013/E-040). Latest restatement published by D wins.
- IDX interim P&L and cash flow are year-to-date. Discrete quarter = YTDq − YTDq−1.
- TTM = latest YTD + last FY − prior-year same YTD; when the latest report is Q4, TTM = FY.

## Ratios (INDEPENDENT definitions; Vestora's exact variants noted)

| Metric | Formula | Notes |
|---|---|---|
| EPS TTM | NI_TTM / shares | Vestora BBCA EPS 472 (calculator default) |
| BVPS | equity / shares | |
| PE | P / EPS, signed | negative kept (E-016) |
| PBV | P / BVPS, BVPS>0 | |
| ROE TTM | NI_TTM / equity_latest | average-equity variant possible (UNKNOWN) |
| ROA TTM | NI_TTM / assets_latest | |
| ROIC | EBIT_TTM·(1−22%) / (equity + debt − cash) | 22% statutory rate assumption |
| ROCE | EBIT_TTM / (assets − current liabilities) | |
| Margins | gross/operating/net profit ÷ revenue (TTM) | |
| DER | total debt / equity; null for banks | E-012 |
| Liabilities/Equity | total liabilities / equity | |
| Current ratio | CA / CL; null for banks | |
| Interest coverage | EBIT / |interest expense| | |
| FCF | CFO − |capex| | |
| Cash-flow quality | CFO / NI; accrual ratio = (NI − CFO)/assets | |
| Growth YoY | TTM_t / TTM_{t−4q} − 1; if base<0: (x−b)/|b| | null when base TTM incomplete |

## Financial health — Piotroski F-score (standard 9 tests, annual vs prior annual)
ROA>0 · CFO>0 · ΔROA>0 · CFO>NI · Δ(LTD/avg assets)<0 · Δcurrent ratio>0 · no share increase · Δgross margin>0 · Δasset turnover>0.
Missing inputs → test = null, `available` reports how many were evaluated (never scored as fail).

## Sector-relative
- median over sector members with a valid value; null if < `minMembers` (default 5, INDEPENDENT; U-03).
- premium = value/median − 1 (VERIFIED E-014). Unknown either side → "not comparable".
- Historical band: μ, σ (sample), ±1σ/±2σ, z, percentile rank (HIGH, E-015).

## Scoring model
See `SCORING_MODEL.md`.
