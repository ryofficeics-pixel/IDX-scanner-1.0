# Research harness

Observation scripts used for EVIDENCE_LOG. Run from a scratch directory (they write `pages/`), never in CI.

- `crawl.js <path…>` — renders public pages, saves visible text + JSON responses the page fetched itself. 2.5 s between pages.
- `calcexp.js '<json cases>'` — fills the public client-side valuation calculator, one case per row `[price, eps, bvps, dps, g, r, gT]`, prints the four method values, blend and sensitivity grid.

Rules: public pages only, no login, stop on any challenge page, keep request volume minimal.
