# IDX Scanner 1.0

Vercel-compatible IDX quote scanner and research signal engine. Signals are screening candidates, not a proven profitable trading strategy. No endpoint executes trades.

The early-detection revision and its train/validation/test evidence are documented in [the engineering report](EARLY_DETECTION_REPORT_2026-09-08.md). The existing UI is unchanged. Review the report's limitations before deploying the revision.

Production:

- https://idx-scanner-1-0.vercel.app

Repository:

- https://github.com/ryofficeics-pixel/IDX-scanner-1.0

## Routes

- `/` serves `public/index.html`
- `/api/scan` returns quote-driven recommendations without requiring CSV
- `/api/enrich?symbols=BBCA,BBRI` fetches optional Telmi and Stockbit confirmation data on demand
- `/api/health` returns service, provider, session, scan, and cache status
- `/api/idx-quotes` remains available as a legacy quote endpoint
- `/api/flow-upload` optionally persists CSV broker flow rows to Supabase. Requires `API_WRITE_KEY` (`X-API-Key` or `Authorization: Bearer`); rate-limited, max 5000 rows/2 MB.
- `/api/alert` forwards signals to ntfy. Same `API_WRITE_KEY` requirement. Both write endpoints return 503 until the key is set and have no wildcard CORS (set `ALLOWED_ORIGINS` for cross-origin).

CSV upload is optional and is only for broker-flow enrichment. The core scanner must work without CSV.

## Sync on Open

The browser starts one core scan when the application is opened. After the scan is ready, `/api/enrich` is requested only for up to 20 relevant candidates (recommendations first, then watchlist). The default repeat interval is `Saat buka` (`0`), which means no background polling after that initial sync. Users can optionally select a 1, 5, or 15 minute repeat interval while the tab remains open.

This design matches serverless execution: no always-on worker is required. A manual `Force Sync`, an external-data refresh, or opening a detail that has not yet been enriched creates a new request.

## Optional External Enrichment

External data is deliberately separated from the core signal engine:

- Telmi Finance uses the official Open API and can contribute stock signals and top-pick fundamentals.
- Stockbit is supported through the bundled, user-operated [read-only gateway](stockbit-gateway/README.md). Persistent Stockbit authentication stays outside Vercel and outside browser code.
- External data is shown as confirmation/contrast in the `External` detail tab.
- External values never modify the core scanner score, recommendation gates, or risk controls.
- No endpoint in this project places, modifies, or cancels an order.

Provider failures are non-fatal. `/api/enrich` still returns a structured result when a provider is disabled, restricted by its subscription plan, or temporarily unavailable; `/api/scan` continues independently.

## Universe Coverage

The IDX universe is loaded from `data/idx-symbols.json` and currently contains 900+ symbols. The frontend scans the full universe in chunks of 300 symbols with limited concurrency so all issuers can be evaluated without rendering 900 cards at once or blocking tab navigation.

The UI renders a lighter active subset by default:

- current scan recommendations
- live quote results
- default liquid symbols
- user watchlist

Search can still query the wider universe.

## Provider Limitations

Quote priority is TradingView, then the IDX summary surface for missing symbols, then Yahoo quote/chart fallback. Daily and five-minute histories come from Yahoo. Official IDX summary access can return HTTP 403; missing flow remains unavailable rather than being inferred from bid/offer values.

Known behavior:

- Yahoo quote batches may return `HTTP 401` or rate-limit.
- The scanner falls back to chart data with concurrency limiting.
- If chart data also fails, the API returns structured `NO_DATA`.
- No fake prices, fake scores, random recommendations, or hardcoded recommendation output are used.
- Fetch timestamps are not exchange timestamps. Fetch-only quotes need completed market candles for actionable signals; otherwise freshness gates block buys. New BOW patterns stay on watch until intraday recovery is observed.

## Research confluence (STRONG BUY filter)

Each scan signal with daily history gets `research` (grade A/B/C, score, confirmations, vetoes) and a tick-correct `tradePlan` (entry area, stop below support, TP1 at resistance, TP2 = 3R, break-even after fees, ARA/ARB). With `RESEARCH_CONFLUENCE=gate` (default) a STRONG_BUY with a validated veto is downgraded to BUY, and a BUY with grade A, R:R ≥ 2 and strong data quality/confidence is upgraded to STRONG_BUY. `annotate` only attaches data; `off` disables it. Evidence and limits: [CONFLUENCE_VALIDATION.md](VESTORA-ENGINE-RESEARCH/verification/CONFLUENCE_VALIDATION.md). Re-validate with `node scripts/validateConfluence.js`.

## Early-detection research

The backend separates setup, trigger, confirmation, entry efficiency, and risk. It exposes optional lifecycle metadata while retaining the existing recommendation collections. History enrichment is capped at 72 candidates per scan request (60 for evening scans), selected from quiet setups, liquidity, relative volume, and optional prior candidate state. Redis is optional; it does not run a background scanner.

Use Node.js 18+ for the scanner (Node.js 22+ for the optional Stockbit gateway):

```sh
npm install
npm run check
npm run test:api
npm run test:e2e
node --test stockbit-gateway/test/*.test.js
node scripts/benchmarkScan.js scan 120
node scripts/captureReplayData.js .replay-cache/replay-data.json
node scripts/intradayBacktest.js .replay-cache/replay-data.json train
node scripts/intradayBacktest.js .replay-cache/replay-data.json validation
# Freeze the candidate before evaluating this period; do not tune on these outcomes.
node scripts/intradayBacktest.js .replay-cache/replay-data.json test .replay-cache/replay-test.json --pipeline
node scripts/morningBacktest.js .replay-cache/replay-data.json test
```

Install the matching Chromium build with `npx playwright install chromium` for E2E tests. `PLAYWRIGHT_CHROMIUM_EXECUTABLE` can point to an existing Chromium executable when a bundled runtime provides one.

Capture refuses to overwrite an existing dataset. Replay data stays under ignored `.replay-cache/`, outside Playwright's disposable `test-results/`. A later capture is not the same historical sample: provider retention windows roll forward. The legacy optimizer scripts are retired because their scoring/fill assumptions are unsuitable for this evaluation.

The replay uses completed five-minute bars, prior completed daily context, next-open entries, costs, and conservative same-bar target/stop handling. Its chronological 60/20/20 split is one holdout experiment, not a multi-year or multi-fold profitability validation. A sampled present-day universe cannot prove whole-exchange discovery coverage or eliminate survivorship bias.

## Calendar, Universe and Flow Fallback

Ported from [fzn0x/idx](https://github.com/fzn0x/idx) (MIT, see `THIRD_PARTY_NOTICES.md`):

- `data/idx-holidays.json` + `lib/market/holidays.js`: IDX trading holidays. The session is `CLOSED` (with `closedReason` / `holiday`) on holidays, and `/api/scan` returns `tradingDay` and `lastTradingDate`. Update the JSON when IDX announces a new holiday; years without rows only close weekends.
- `data/idx-symbols.json`: +51 issuers from the KSEI register that were missing.
- Opt-in `IPOT_FLOW_ENABLED=1`: for up to 20 candidates the IDX summary did not cover, fills foreign buy/sell/net from Indo Premier's public broker-summary pages for the last completed session, and attaches a `bandar` (top-N broker concentration) reading to the signal. `bandar` is informational and never changes score or gates. Figures of a million or more are rounded by the source (`rounded: true`). Failures degrade to "no flow".

## Cache Behavior

Server cache:

- `/api/scan` caches scan results briefly in memory.
- Provider responses are cached briefly to reduce rate-limit pressure.
- API diagnostics include `cacheHit` and `cacheAgeMs`.
- Telmi datasets are cached for five minutes per warm runtime; Stockbit gateway requests are cached for two minutes per symbol set.

Client cache:

- The frontend stores the last successful scan in localStorage.
- Cache payload includes timestamp, marketDate, provider, and diagnostics.
- Corrupt localStorage is ignored safely.
- Old cache is never silently presented as live data.
- Previous-market-date cache is rendered as `Last saved snapshot`, not active recommendations.

## Stale Data Interpretation

The UI shows:

- `lastUpdated`
- `dataAgeMinutes`
- provider
- scan mode: `live`, `cache`, `stale`, `snapshot`, or `no-data`
- scanned/valid/noData/failed counts

If data age is greater than 15 minutes while the payload session is an IDX market-hours state, the UI shows:

```text
STALE DATA — DO NOT TRADE
```

## Debug Test Params

Debug fault injection only works when `debug=1`, and is disabled when `VERCEL_ENV=production` unless `ALLOW_DEBUG=1`.

Supported `/api/scan` query params:

- `forceProviderFail=1`
- `forceQuoteFail=1`
- `forceChartFail=1`
- `mockTime=ISO_DATETIME`
- `mockProviderDelayMs=NUMBER`
- `corruptOneSymbol=1`

Examples:

```bash
/api/scan?symbols=BBCA,BBRI&debug=1
/api/scan?symbols=BBCA&debug=1&forceProviderFail=1
/api/scan?limit=120&debug=1&forceQuoteFail=1
/api/scan?symbols=BBCA&debug=1&mockTime=2026-06-11T02:30:00.000Z
```

## Diagnostics

`/api/scan` includes:

- `diagnostics.providerPrimaryStatus`
- `diagnostics.providerFallbackStatus`
- `diagnostics.providerLatencyMs`
- `diagnostics.cacheHit`
- `diagnostics.cacheAgeMs`
- `diagnostics.scanStartedAt`
- `diagnostics.scanFinishedAt`
- `diagnostics.dataFreshness`
- `diagnostics.failedSymbols`
- `diagnostics.validRatio`
- `diagnostics.noDataRatio`

`/api/health` includes:

- service/version/commit
- server time
- IDX session state
- last successful scan timestamp
- last scan valid count
- last scan failed count
- provider status summary
- cache status

## Signal Calculation Factors

Signals are calculated from live provider data and optional chart history. The engine does not use fake data or hardcoded recommendations.

Core scoring factors:

- price change versus previous close
- current volume versus average volume
- projected session volume adjusted by IDX session progress
- intraday trend from recent candles
- daily trend from SMA5 versus SMA20
- price position inside the daily high-low range
- VWAP distance when intraday volume candles are available
- 5-day and 20-day breakout proximity
- traded-value liquidity score
- provider data freshness
- gap-control score for excessive daily moves
- intraday volatility-control score
- IHSG market context

BUY and STRONG_BUY are gated by risk controls. A high raw score is not enough if the stock is illiquid, stale, far below VWAP, fading from the high, too volatile, or if market context is weak.

## Tests

Install dependencies:

```bash
npm install
```

Run syntax checks:

```bash
npm run check
```

Run API and signal sanity tests:

```bash
npm run test:api
```

Run Playwright E2E:

```bash
npm run test:e2e
```

Run stress tests:

```bash
npm run test:stress
```

Stress endpoints:

- `/api/health`
- `/api/scan?symbols=BBCA,BBRI,BMRI&debug=1`
- `/api/scan?limit=120&debug=1`

Acceptance threshold:

- Stress test must complete without more than 2% non-200 responses.

## Vercel Environment Variables

All integrations below are optional:

```env
TELMI_API_KEY=
TELMI_API_BASE_URL=https://api-finance.telmi.id/api/v1/open

STOCKBIT_GATEWAY_URL=https://your-read-only-gateway.example/v1/enrich
STOCKBIT_GATEWAY_TOKEN=
STOCKBIT_GATEWAY_TIMEOUT_MS=9000

SUPABASE_URL=https://mbjkpqxnbheatmtoodvf.supabase.co
SUPABASE_SERVICE_ROLE_KEY=
```

Never expose any API key, service-role key, Stockbit session, or gateway token in frontend code. Store them only as server-side Vercel environment variables.

Telmi endpoints used by the provider:

- `GET /market/stock-signals`
- `GET /stocks/top-picks`

Some Telmi endpoints can require a higher subscription tier. That is reported as `partial` or `error`; it does not break the core scan.

### Stockbit gateway contract

This repository includes a production-oriented implementation under [`stockbit-gateway/`](stockbit-gateway/README.md). It is a separate Node.js 22 container based on the MIT-licensed `stockbit-mcp/core` API. Run exactly one persistent instance; do not deploy it as a serverless function because the Stockbit refresh token rotates and its encrypted state must persist.

`STOCKBIT_GATEWAY_URL` must accept:

```http
POST /v1/enrich
Authorization: Bearer <STOCKBIT_GATEWAY_TOKEN>
Content-Type: application/json

{"symbols":["BBCA","BBRI"]}
```

It may return either an `enrichments` object, a `data` object, or a `data` array. Recommended normalized response:

```json
{
  "ok": true,
  "enrichments": {
    "BBCA": {
      "sentiment": "bullish",
      "summary": "Stockbit detector: Big Acc · LAST_7_DAYS",
      "brokerSummary": {
        "netBuyValue": 1250000000,
        "topBuyers": [{ "broker": "YP", "value": 800000000 }]
      },
      "orderbook": {
        "imbalance": 18.4,
        "bestBid": 9575,
        "bestOffer": 9600
      },
      "fundamentals": { "pe": 18.2, "pbv": 4.1 }
    }
  }
}
```

The server applies an allowlist before returning gateway data to the browser. Unknown fields are discarded.

For remote gateways, HTTPS is mandatory so the bearer token is never sent in plaintext. HTTP is accepted only for localhost development. The bundled gateway calculates orderbook imbalance from the same top-five depth on each side; Stockbit can expose unequal full-ladder lengths, which are not directly comparable.

## Flow Archive (for future backtests)

Daily foreign flow and broker summaries are not available historically from free APIs, so the app records them.

- Schema: `supabase/migrations/20261203000000_flow_archive.sql` creates `idx_daily_flow` (all stocks per day: OHLC, volume, value, frequency, foreign buy/sell/net) and `idx_broker_summary` (IPOT top brokers per side). RLS is on with no policies, so only the service role can read or write.
- `/api/flow-record` records the latest completed session. A Vercel Cron runs it on weekdays at 10:40 UTC (17:40 WIB). Auth: `Authorization: Bearer $CRON_SECRET` (Vercel sends it when `CRON_SECRET` is set) or `API_WRITE_KEY`. `?date=YYYY-MM-DD` re-records a day. The response reports each source's status (`ok`, `source_failed`, `date_mismatch`, `write_failed`). It never stores a day the source labels with another date.
- IPOT broker rows are archived for the 40 most-traded symbols when `IPOT_FLOW_ENABLED=1`.
- History also fills automatically: each cron run records up to 6 older sessions (walking back to `FLOW_BACKFILL_FROM`, default 2021-01-04; `FLOW_BACKFILL=0` disables). `GET /api/flow-record?mode=backfill` (same auth) records up to 10 older sessions per call, so an external scheduler (e.g. cron-job.org with the `Authorization` header) can finish the history in about a day. It stops at the first source failure.
- Or backfill history from your own computer (IDX blocks most cloud IPs):
  `SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/backfillFlow.js --from 2021-01-04 --to 2026-12-02`
  It sends one request every 4 s, upserts (safe to re-run), and stops after 5 consecutive failures; resume with `--from`. Use `--out file.jsonl` to save without Supabase.

## Supabase Table

Run this in the Supabase SQL editor before using `/api/flow-upload`:

```sql
CREATE TABLE IF NOT EXISTS idx_flow_data (
  symbol TEXT NOT NULL,
  trade_date DATE NOT NULL,
  broker_buy NUMERIC,
  broker_sell NUMERIC,
  foreign_buy NUMERIC,
  foreign_sell NUMERIC,
  net_buy NUMERIC,
  freq_buy INTEGER,
  freq_sell INTEGER,
  volume_avg5d NUMERIC,
  source TEXT,
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (symbol, trade_date)
);
```

## Terminology

Price-volume signals are labeled as proxy signals.

- Use `Accumulation Proxy`.
- Use `Distribution Proxy`.
- Do not call price-volume proxy "broker accumulation".
- If broker flow is missing, the UI shows `Broker flow unavailable`.

## Known Limitations

- Yahoo Finance is not an official IDX market-data SLA provider.
- Provider rate limits or endpoint changes can affect availability.
- Server memory cache is per runtime instance and may reset between deployments or cold starts.
- Browser localStorage cache is device-specific.
- Broker flow requires optional CSV/Supabase data and is not required for core recommendations.
- Telmi usefulness and coverage depend on the configured Telmi plan and current API response.
- Stockbit enrichment remains disabled until the bundled gateway is hosted, authenticated, and connected through the Vercel environment variables.
- External confirmation can disagree with the core scanner; disagreement is displayed as `SUMBER BERBEDA ARAH`, not silently averaged into a score.
