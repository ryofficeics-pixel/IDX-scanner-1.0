# Data source analysis

| Dataset | Vestora (observed/stated) | Open source for us | Notes |
|---|---|---|---|
| Daily OHLCV, adjusted | ingest 10:00 UTC (17:00 WIB) daily [E-120] | existing providers (TradingView scanner, Yahoo chart) | Adjust for splits/rights/bonus; keep raw too |
| Intraday | 60-min bars, raw, not used in metrics [E-121] | Yahoo 5-min (existing) | never mix raw intraday with adjusted daily |
| Broker summary | daily, ~20k rows/day backfill [E-120] | IPOT broker summary (existing `lib/providers/ipotProvider.js`), Stockbit gateway (user-operated) | rows = stock × broker × day |
| Foreign flow | from broker/member classification [E-060] | IDX summary, IPOT foreign page | label = member ownership |
| Financial statements PIT | 27,741 reports with publication date [E-121] | IDX XBRL / financial-report disclosures | store `published_at`; IDX interim P&L is YTD |
| Corporate actions | daily 00:03 UTC job [E-120] | IDX announcements, KSEI | cum/ex/recording/payment |
| Shareholders (≥1% KSEI, holder counts, HSC list) | red-flag sources [E-100] | KSEI monthly, IDX announcements | monthly cadence |
| Trading status (halts) | [E-100] | IDX announcements | |
| Consensus estimates | third-party provider | none free | not reconstructed |
| Valuation history | third-party, publication dates not verified by Vestora | derive from own PIT data | prefer own derivation |

Provider dependency risk: IDX endpoints can return HTTP 403 (already documented in this repo's README).
