# Data engine

Covers DATA_ARCHITECTURE / DATA_SCHEMA / POINT_IN_TIME_DATA / DATA_VALIDATION.

## Observed Vestora pipeline (E-120)
Daily jobs (UTC): corporate actions 00:03 → ingest prices + broker summary + corporate actions 10:00 → index 10:21 → issuer stats from market snapshot 10:30 → broker backfill 11:00 (~20k rows) → metric recompute 11:08 → ratings 11:30; 2-hourly backfill; dead-letter queue; public status page with run history.

## Proposed schema (INDEPENDENT, SQL-agnostic)
```
issuer(symbol PK, name, sector, subsector, board, listed_at, delisted_at)
daily_bar(symbol, date, open, high, low, close, volume, value, freq, raw_close, adj_factor, PK(symbol,date))
corporate_action(id, symbol, type, cum_date, ex_date, recording_date, payment_date, ratio, amount, announced_at)
financial_report(symbol, fiscal_year, quarter, period_end, published_at, cumulative bool, source_url, version, PK(symbol,period_end,version))
financial_item(report_key, item, value)            -- long format, one row per line item
broker_summary(symbol, date, broker, buy_value, buy_volume, sell_value, sell_volume, PK(symbol,date,broker))
broker(code PK, name, ownership 'foreign'|'domestic', valid_from, valid_to)
trade_flow_level(symbol, date, price, s_freq, s_lot, b_freq, b_lot)   -- E-140
shareholder_snapshot(symbol, as_of, holders_count, public_pct, top10_pct, unidentified_pct)
trading_status(symbol, date, status, reason)
metric_daily(symbol, date, metric, value, source_report_key)        -- recomputable cache
job_run(job, started_at, finished_at, data_date, rows, status, error)
```

## Point-in-time
- Every derived metric stores the `source_report_key` (and therefore `published_at`).
- Never overwrite a report; restatements are new `version`s with their own `published_at`.
- Adjusted prices: keep `raw_close` + cumulative `adj_factor` so any date's adjustment can be rebuilt; intraday stays raw (as Vestora does, E-121).
- Universe by date from `listed_at/delisted_at` (survivorship).

## Validation rules
OHLC consistency (low ≤ open,close ≤ high); close within previous day's ARA/ARB (else flag corporate action or bad data); price on tick grid; volume multiple of 100 shares for regular board; broker summary Σbuy = Σsell = session value (±rounding); foreign class present for every broker code; report balance-sheet identity (assets = liabilities + equity ±1%); YTD flows non-decreasing where sign-stable; stale data flag (`meta.stale`, as Vestora's API does).
