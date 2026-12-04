# Reconnaissance (Phase 1)

| Item | Result |
|---|---|
| Target reachable | yes, HTTP 200, `https://vestora.mpix.ai/` |
| Stack | Next.js app router (RSC), Cloudflare CDN + bot script + RUM beacon; "Cloudflare D1" named on homepage [E-120] |
| Public pages | `/`, `/saham/{T}`, `/screener`, `/pilihan`, `/sinyal`, `/red-flag`, `/forensik`, `/heatmap`, `/banding`, `/broker`, `/kalender-dividen`, `/tools/valuasi-wajar` (6 calculators), `/status`, `/ketentuan`, `/privasi`, `/refund` |
| Login-gated | `/pasar`, `/ruang` (redirect to `/masuk`), backtest run ("Fitur Pro"), Vesta AI, saved screeners/watchlist |
| JSON observed | `GET /api/v1/pilihan/narasi`, `GET /api/v1/korelasi?tickers=…&hari=90` → `{data, meta:{asOf, stale}}` |
| sitemap.xml | serves the HTML app shell (no sitemap) |
| Tools in this environment | Chromium + Playwright (pre-installed), Node 22, Python 3.13 + pandas/numpy |
| Existing screener | this repo: Node ≥18, Vercel functions (`api/`), engines in `lib/engine/`, providers TradingView/IDX/Yahoo/IPOT/Telmi/Stockbit-gateway, `node:test` suite (86 tests) |
