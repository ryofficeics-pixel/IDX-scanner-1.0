'use strict';

// Redundant price-history router.
//   daily:    Yahoo (query1 -> query2)  ->  TradingView chart feed  ->  Stockbit gateway
//   intraday: Yahoo (query1 -> query2)  ->  TradingView chart feed
// Yahoo is fetched per symbol; fallbacks run in batches only for the symbols that are
// still missing (or whose intraday feed is stale). Every source failure degrades to
// "no rows" and is reported in diagnostics; nothing is ever synthesized.

const { mapLimit } = require('../utils/async');
const yahoo = require('./yahooProvider');
const tvChart = require('./tradingViewChartProvider');
const stockbit = require('./stockbitGatewayProvider');
const { sessionContext } = require('../market/idxSession');

const MIN_DAILY_BARS = 60;
const INTRADAY_STALE_MS = 20 * 60 * 1000;
const TV_INTRADAY_BARS = 1500; // ~1 month of 5m bars
const TV_DAILY_BARS = 300;
const STOCKBIT_DAILY_LIMIT = 20;

const LIVE = new Set(['MORNING', 'AFTERNOON', 'PRE_CLOSE']);

function lastTime(rows) {
  const ts = rows?.length ? Date.parse(rows.at(-1).timestamp || rows.at(-1).date) : NaN;
  return Number.isFinite(ts) ? ts : null;
}

function intradayStale(rows, now) {
  if (!rows?.length) return true;
  if (!LIVE.has(sessionContext(now).status)) return false;
  const last = lastTime(rows);
  return last == null || now.getTime() - last > INTRADAY_STALE_MS;
}

async function settle(label, task, deps) {
  try { return { ok:true, value:await deps.bounded(label, deps.timeoutMs, task) }; } catch (error) { return { ok:false, error }; }
}

/**
 * @returns {Promise<{bySymbol:Object<string,{daily:object[],intraday:object[],dailySource:string|null,intradaySource:string|null}>,
 *   diagnostics:{dailySources:object,intradaySources:object,fallbackErrors:string[],failed:string[]}}>}
 */
async function getBatchHistory(symbols, options = {}) {
  const now = options.now ? new Date(options.now) : new Date();
  const bounded = options.bounded || ((label, ms, task) => task());
  const providers = { yahoo, tvChart, stockbit, ...(options.providers || {}) };
  const bySymbol = {};
  const errors = [];
  const note = (message) => { if (errors.length < 12) errors.push(String(message).slice(0, 120)); };

  // 1. Primary: Yahoo per symbol (with its own query1 -> query2 failover).
  await mapLimit(symbols, options.concurrency || 16, async (symbol) => {
    const [daily, intraday] = await Promise.all([
      settle(`DAILY_${symbol}`, () => providers.yahoo.getDailyHistory(symbol, '1y', '1d'), { bounded, timeoutMs:12000 }),
      settle(`INTRADAY_${symbol}`, () => providers.yahoo.getIntradayHistory(symbol, '1mo', '5m'), { bounded, timeoutMs:8000 }),
    ]);
    bySymbol[symbol] = {
      daily:daily.ok && Array.isArray(daily.value) ? daily.value : [],
      intraday:intraday.ok && Array.isArray(intraday.value) ? intraday.value : [],
      dailySource:null,
      intradaySource:null,
    };
    if (bySymbol[symbol].daily.length >= MIN_DAILY_BARS) bySymbol[symbol].dailySource = 'yahoo';
    if (bySymbol[symbol].intraday.length) bySymbol[symbol].intradaySource = 'yahoo';
  });

  // 2. TradingView chart feed for missing daily / missing-or-stale intraday, one socket each.
  const needDaily = symbols.filter((s) => !bySymbol[s].dailySource);
  // Live session: always race the second feed and keep the freshest bars (both free feeds lag).
  const live = LIVE.has(sessionContext(now).status);
  const needIntraday = symbols.filter((s) => live || intradayStale(bySymbol[s].intraday, now));
  const [tvDaily, tvIntraday] = await Promise.all([
    needDaily.length ? settle('TV_DAILY', () => providers.tvChart.getBatchHistory(needDaily, { timeframe:'1D', count:TV_DAILY_BARS, timeoutMs:9000 }), { bounded, timeoutMs:10000 }) : null,
    needIntraday.length ? settle('TV_INTRADAY', () => providers.tvChart.getBatchHistory(needIntraday, { timeframe:'5', count:TV_INTRADAY_BARS, timeoutMs:9000 }), { bounded, timeoutMs:10000 }) : null,
  ]);
  if (tvDaily && !tvDaily.ok) note(`TradingView daily failed: ${tvDaily.error?.message}`);
  if (tvIntraday && !tvIntraday.ok) note(`TradingView intraday failed: ${tvIntraday.error?.message}`);
  for (const symbol of needDaily) {
    const rows = tvDaily?.ok ? tvDaily.value.rows.get(symbol) : null;
    if (rows?.length >= MIN_DAILY_BARS) Object.assign(bySymbol[symbol], { daily:rows, dailySource:'tradingview' });
  }
  for (const symbol of needIntraday) {
    const rows = tvIntraday?.ok ? tvIntraday.value.rows.get(symbol) : null;
    if (!rows?.length) continue;
    const current = bySymbol[symbol].intraday;
    // Keep whichever feed is fresher; TradingView's free feed lags ~10-15 min.
    if (!current.length || (lastTime(rows) ?? 0) > (lastTime(current) ?? 0)) Object.assign(bySymbol[symbol], { intraday:rows, intradaySource:'tradingview' });
  }
  for (const result of [tvDaily, tvIntraday]) if (result?.ok && result.value.errors.length) note(`TradingView: ${result.value.errors.slice(0, 3).join(', ')}`);

  // 3. Stockbit gateway (self-hosted, optional) for daily still missing.
  const stillDaily = symbols.filter((s) => !bySymbol[s].dailySource).slice(0, STOCKBIT_DAILY_LIMIT);
  if (stillDaily.length && providers.stockbit.configurationStatus?.().configured) {
    const result = await settle('STOCKBIT_DAILY', () => providers.stockbit.getDailyBars(stillDaily, { bars:260 }), { bounded, timeoutMs:20000 });
    if (!result.ok) note(`Stockbit daily failed: ${result.error?.message}`);
    else {
      for (const symbol of stillDaily) {
        const rows = result.value.bars?.[symbol];
        if (rows?.length >= MIN_DAILY_BARS) Object.assign(bySymbol[symbol], { daily:rows, dailySource:'stockbit' });
      }
      if (result.value.errors?.length) note(`Stockbit: ${result.value.errors.slice(0, 3).join(', ')}`);
    }
  }

  const count = (key) => symbols.reduce((acc, s) => { const k = bySymbol[s][key] || 'none'; acc[k] = (acc[k] || 0) + 1; return acc; }, {});
  return {
    bySymbol,
    diagnostics:{
      dailySources:count('dailySource'),
      intradaySources:count('intradaySource'),
      fallbackErrors:errors,
      failed:symbols.filter((s) => !bySymbol[s].dailySource || !bySymbol[s].intraday.length),
    },
  };
}

module.exports = { getBatchHistory, intradayStale, MIN_DAILY_BARS, INTRADAY_STALE_MS };
