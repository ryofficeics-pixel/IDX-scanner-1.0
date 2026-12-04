# Valuation engine

Code: `engines/valuation/intrinsic.js`. Tests: `engines/test/reference.test.js` (28 cases + 50 grid cells).
Covers the requested DCF.md / FAIR_VALUE.md / VALUATION_ASSUMPTIONS.md / IMPLEMENTATION.md topics in one file.

## Reproduced calculator (VERIFIED, E-020…E-025)

Inputs: P price, EPS (TTM), BVPS, DPS, g (5-yr growth %), r (discount %), gT (terminal %). Defaults seen for BBCA: g 10.5, r 11, gT 4.

| ID | Method | Expression | Valid when |
|---|---|---|---|
| V-01 | Graham | √(22.5·EPS·BVPS) | EPS>0, BVPS>0 |
| V-02 | DCF 2 tahap | 0.85·[Σₜ₌₁⁵ EPS(1+g)ᵗ/(1+r)ᵗ + EPS(1+g)⁵(1+gT)/((r−gT)(1+r)⁵)] | EPS>0, r>gT |
| V-03 | Peter Lynch | EPS·clamp(g + 100·DPS/P, 8, 25) | EPS>0 |
| V-04 | Gordon | DPS(1+gD)/(r−gD), gD=min(g/2, 6%) | DPS>0, r>gD |
| V-05 | Blend | Σwᵢ·round(Vᵢ)/Σwᵢ over valid methods; default w = 25/35/20/20 | ≥1 valid |
| — | Sensitivity | V-02 on r∈{9..13}%, g∈{6..14}% | — |

Observed assumptions/behaviours: the 0.85 factor is indistinguishable from "FCF = 85% of EPS" (linear); no cap on g in DCF/Lynch-input; no guard when r is barely above gT (value explodes: 436,979 at gT 10.9 / r 11) — our implementation keeps parity; callers should guard (see limitations). DDM ignores gT. Negative g allowed (DDM gD = g/2 with no floor).

## Independent additions

| ID | Method | Notes |
|---|---|---|
| V-06 | Bull/base/bear | g ±4 pp, r ∓1 pp around base |
| V-07 | FCFF DCF | EV → equity (− net debt) per share; reports terminal-value share of EV |
| V-08 | Sector-relative | EPS·median sector PE, BVPS·median sector PBV, mean of available legs. Vestora's own combination UNKNOWN (U-01) |
| — | Multiples | PE, PBV, earnings yield, dividend yield, EV/EBITDA, EV/Sales, FCF yield (null on non-positive denominators) |

## Limitations

- EPS-based DCF overstates value for capital-intensive or high-payout-need firms; prefer V-07 where FCF is available.
- Banks: DCF on EPS and Graham are weak; use PBV vs ROE (justified PBV = (ROE−g)/(r−g)) — not yet implemented (task).
- Guard: if r − gT < 2 pp or terminal share > 85% of EV, mark result low-confidence (recommended for integration).
