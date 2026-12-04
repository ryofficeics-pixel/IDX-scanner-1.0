# Tool evaluation

Licences and status from prior knowledge, NOT re-verified in this session (repos not fetched); verify before adoption.
The screener is Node.js; most quant libraries are Python, so adoption would add a second runtime.

| Tool | Licence (as known) | Fit | Decision |
|---|---|---|---|
| Playwright | Apache-2.0 | used for black-box observation; already a devDependency here | USE (research only) |
| Chrome DevTools Protocol | BSD-3 | network capture already covered by Playwright events | not needed |
| OpenBB | AGPL-3.0 | broad data SDK, weak IDX coverage; AGPL risk for hosted use | NO |
| vectorbt | Apache-2.0 + Commons Clause | fast vectorised research; no ARA/ARB, lot, PIT universe semantics | optional offline cross-check |
| Backtrader | GPL-3.0 | event-driven, unmaintained since ~2021; GPL | NO |
| QuantStats | Apache-2.0 | tear-sheets; metrics reimplemented in `backtest/metrics.js` | optional for reports |
| TA-Lib | BSD (C lib) | native build; repo already uses `technicalindicators` (MIT) | NO |
| pandas-ta (fork) | MIT (upstream) | Python only | NO |
| Financial Modeling Prep | commercial API | thin IDX fundamentals | NO |
| FinRobot | Apache-2.0 | agent framework; heavy | ideas only for ai-engine |
| Qlib | MIT | ML research platform, CN-market oriented data layer | later, for factor research |

Result: zero new runtime dependencies. `engines/` uses Node built-ins only.
