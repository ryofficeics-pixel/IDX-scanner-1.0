'use strict';

// Records one completed session into the flow archive:
//  1. IDX stock summary for that date (all listed stocks: OHLC, volume, value, foreign buy/sell).
//  2. Optional IPOT broker summaries for the most-traded symbols (IPOT_FLOW_ENABLED=1).
// Never invents data: a source that fails or returns another date is reported, not stored.

const idx = require('../providers/idxProvider');
const ipot = require('../providers/ipotProvider');
const archive = require('../store/flowArchive');
const { latestSession, isTradingDay, previousTradingDay } = require('../market/holidays');

async function recordSession({ date, now = new Date(), brokerLimit = 40, budgetMs = 40000, deps = {} } = {}) {
  const getSummary = deps.getStockSummaryForDate || idx.getStockSummaryForDate;
  const getSessionFlow = deps.getSessionFlow || ipot.getSessionFlow;
  const upsertDaily = deps.upsertDaily || archive.upsertDaily;
  const upsertBrokers = deps.upsertBrokers || archive.upsertBrokers;
  const ipotOn = deps.ipotEnabled ?? process.env.IPOT_FLOW_ENABLED === '1';
  const deadline = Date.now() + budgetMs;
  const tradeDate = date || latestSession(now);
  const report = { tradeDate, idx:{ status:'skipped' }, ipot:{ status:ipotOn ? 'pending' : 'disabled' } };
  if (!isTradingDay(tradeDate)) { report.idx.status = 'not_trading_day'; return report; }

  let rows = [];
  try {
    rows = await getSummary(tradeDate);
    const mismatched = rows.filter((r) => r.tradeDate && r.tradeDate !== tradeDate).length;
    if (!rows.length) report.idx = { status:'empty' };
    else if (mismatched === rows.length) { report.idx = { status:'date_mismatch', sourceDate:rows[0].tradeDate }; rows = []; }
    else {
      const db = rows.filter((r) => !r.tradeDate || r.tradeDate === tradeDate).map((r) => archive.dailyRow(r, tradeDate, 'idx-stock-summary')).filter(Boolean);
      const w = await upsertDaily(db);
      report.idx = { status:w.ok ? 'ok' : 'write_failed', rows:db.length, written:w.written, error:w.error, upstreamStatus:w.upstreamStatus };
    }
  } catch (e) {
    report.idx = { status:'source_failed', error:String(e?.message || e).slice(0, 80) };
  }

  if (!ipotOn) return report;
  const symbols = (deps.brokerSymbols || rows.slice().sort((a, b) => (b.value || 0) - (a.value || 0)).map((r) => r.symbol)).slice(0, brokerLimit);
  const ipotDaily = [], brokers = [], errors = [];
  let attempted = 0;
  for (const symbol of symbols) {
    if (Date.now() > deadline) break;
    attempted++;
    try {
      const { flow, summary } = await getSessionFlow(symbol, tradeDate);
      brokers.push(...archive.brokerRows(symbol, tradeDate, summary));
      if (flow && !rows.some((r) => r.symbol === symbol && r.foreignBuy != null)) {
        const d = archive.dailyRow({ symbol, value:flow.value, foreignBuy:flow.foreignBuy, foreignSell:flow.foreignSell, rounded:flow.rounded }, tradeDate, 'ipot');
        if (d) ipotDaily.push(d);
      }
    } catch (e) {
      if (errors.length < 5) errors.push(`${symbol}:${String(e?.message || e).slice(0, 40)}`);
    }
  }
  const wb = brokers.length ? await upsertBrokers(brokers) : { ok:true, written:0 };
  const wd = ipotDaily.length ? await upsertDaily(ipotDaily) : { ok:true, written:0 };
  report.ipot = { status:!attempted ? 'no_symbols' : brokers.length ? (wb.ok && wd.ok ? 'ok' : 'write_failed') : 'source_failed',
    attempted, brokerRows:brokers.length, written:wb.written + wd.written, errors, error:wb.error || wd.error };
  return report;
}

const CURSOR_ID = 'idx-stock-summary';

/**
 * Slow history fill: walks backwards from the stored cursor, a few sessions per run, pausing
 * between requests. Stops at the first source failure so a blocked source is not hammered.
 */
async function backfillStep({ now = new Date(), maxDays = 6, pauseMs = 4000, budgetMs = 30000, floor = process.env.FLOW_BACKFILL_FROM || '2021-01-04', deps = {} } = {}) {
  const readCursor = deps.readCursor || archive.readCursor;
  const writeCursor = deps.writeCursor || archive.writeCursor;
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const deadline = Date.now() + budgetMs;
  const start = await readCursor(CURSOR_ID) || latestSession(now);
  const out = { from:start, days:[], stopped:null };
  let cursor = start;
  for (let i = 0; i < maxDays; i++) {
    const date = previousTradingDay(cursor);
    if (date < floor) { out.stopped = 'reached_floor'; break; }
    if (Date.now() + pauseMs > deadline) { out.stopped = 'budget'; break; }
    if (i) await sleep(pauseMs);
    const r = await recordSession({ date, deps:{ ...deps, ipotEnabled:false } });
    out.days.push({ date, status:r.idx.status, rows:r.idx.rows || 0 });
    if (r.idx.status === 'source_failed' || r.idx.status === 'write_failed') { out.stopped = r.idx.status; break; }
    cursor = date;
    await writeCursor(CURSOR_ID, cursor);
  }
  out.cursor = cursor;
  return out;
}

module.exports = { recordSession, backfillStep };
