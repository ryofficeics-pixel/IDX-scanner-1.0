# Feature parity & test strategy

Covers TEST_STRATEGY / FORMULA_VALIDATION / BACKTEST_VALIDATION / FEATURE_PARITY_MATRIX.

Tests: `npm run test:engines` → 26 tests (reference + unit). Existing suite `npm run test:api` unchanged: 86/86 before and after.

| Feature | Parity with Vestora | Max error vs observation | Test |
|---|---|---|---|
| ARA/ARB + position | exact | 0 Rp | reference E-001 |
| Tick grid | exact | — | reference E-001b |
| 52W position | exact (1 obs) | <0.1 pp | E-002 |
| Fibonacci | exact (1 swing) | <0.5 Rp | E-007 |
| Break-even | exact | 0 Rp | E-010 |
| Sector premium | within display rounding | 0.7 pp | E-014 |
| Valuation 4 methods + blend | exact, 28 cases | ≤0.6 Rp | E-020..E-024 |
| DCF sensitivity | exact, 50 cells | ≤0.6 Rp | E-025 |
| Correlation | method match, not recomputed | n/a | unit |
| Piotroski | method match, variant unknown | n/a | unit |
| Vestora score | NOT matched (independent model) | n/a | unit |
| Sector fair value | NOT matched (U-01) | n/a | — |
| S/R, zones, patterns | NOT matched (independent) | n/a | unit |
| Bandar % | hypothesis, untested vs Vestora | n/a | unit |
| Call tracker outcomes | rule-level match, arithmetic of published counts verified | n/a | unit |
| Backtest lab | controls match; outputs unobserved (Pro) | n/a | unit + bias tests |

Formula validation method: encode every observation as a test; tolerance per EVIDENCE_STANDARD. Backtest validation: look-ahead mutation test, fee-accounting identity, ARA/ARB lock tests, gap-stop fill, deterministic random baseline, walk-forward window disjointness. Next: run `backtest/engine.js` on real IDX history (needs bulk OHLCV incl. delisted names) and compare momentum vs random.
