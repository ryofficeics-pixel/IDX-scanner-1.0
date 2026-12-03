# PROJECT_STATUS — 2026-12-03

Current phase: **7 — integrated** (approved 2026-12-03): `lib/engine/researchConfluence.js` wired into `/api/scan` (mode `RESEARCH_CONFLUENCE`, default `gate`); validation in `verification/CONFLUENCE_VALIDATION.md`.

| Module | Discovery | Formula | Implementation | Validation |
|---|---|---|---|---|
| Data engine | done (public) | n/a | schema design only | — |
| Fundamental | done (public) | standard + sector premium VERIFIED | done | unit; Vestora parity partial |
| Valuation | done | VERIFIED (28 cases, 50 grid cells) | done | exact parity |
| Bandarmology | done (public) | hypothesis (H-10) | done + price-level flow | unit only (no broker data vs Vestora) |
| Quant strategy | done | definitions observed | done | unit; no real-data event study yet |
| Backtesting | inventory only (Pro) | controls observed | done | bias tests; no real-data run yet |
| AI engine | blocked (login) | n/a | tool layer | unit |

Completed: recon; 25 public page observations; 2 public JSON endpoints recorded; valuation calculator fully reverse-engineered; ARA/ARB/tick/break-even verified; 12 engine modules; 26 tests; docs.
Not accessible: `/pasar`, `/ruang`, backtest runs, Vesta AI, saved screeners (login/Pro). Stock-page detail panels (fair value, score components) did not render in headless capture.
Hypotheses open: H-10…H-14. Unknowns: U-01…U-14.
Known issues: ARB history dates unverified (U-07); EPS-DCF parity mode has no r≈gT guard; walk-forward chaining drops the inter-window overnight return.

Next actions:
1. Owner decision: create a Vestora account for U-09/U-10 (login-gated)? 
2. Collect FV + score details for ≥5 stocks (U-01, U-02, H-11..H-13).
3. Bulk IDX OHLCV incl. delisted symbols → run momentum vs random backtest and the event study for breakout/accumulation/absorption (Q-05).
4. PIT financial-report provider (IDX XBRL).
5. Track live outcomes of `researchAdjustment` (upgraded/downgraded) vs unadjusted signals; re-run `scripts/validateConfluence.js` on post-2026-12-03 data.
6. Optional: `/api/research/*` endpoints from INTEGRATION_PLAN.
