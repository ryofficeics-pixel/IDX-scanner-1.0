'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const archive = require('../lib/store/flowArchive');
const { recordSession } = require('../lib/runtime/flowRecorder');
const { normalizeStockRow } = require('../lib/providers/idxProvider');

const DATE = '2026-11-30'; // Monday, trading day

test('dailyRow maps IDX summary and rejects bad symbols/dates', () => {
  const r = archive.dailyRow(normalizeStockRow({ StockCode:'BBCA', Close:9000, Previous:8900, High:9050, Low:8850, Volume:1e7, Value:9e10, Frequency:5000, ForeignBuy:4e10, ForeignSell:3e10, Date:`${DATE}T00:00:00` }), DATE, 'idx-stock-summary');
  assert.equal(r.symbol, 'BBCA');
  assert.equal(r.net_foreign, 1e10);
  assert.equal(r.close, 9000);
  assert.equal(archive.dailyRow({ symbol:'bad sym' }, DATE, 'x'), null);
  assert.equal(archive.dailyRow({ symbol:'BBCA' }, '30-11-2026', 'x'), null);
});

test('brokerRows flattens both sides with rank', () => {
  const rows = archive.brokerRows('BBCA', DATE, { buyers:[{ rank:1, code:'YP', lots:100, value:9e8, averagePrice:9000 }], sellers:[{ rank:1, code:'CC', lots:50, value:4e8, averagePrice:9010 }], rounded:true });
  assert.deepEqual(rows.map((r) => [r.side, r.broker, r.rank, r.rounded]), [['buy', 'YP', 1, true], ['sell', 'CC', 1, true]]);
});

test('upsert without Supabase config reports instead of throwing', async () => {
  const r = await archive.upsertDaily([{ symbol:'BBCA' }], { env:{} });
  assert.deepEqual(r, { ok:false, error:'SUPABASE_NOT_CONFIGURED', written:0 });
});

test('upsert chunks and sends merge-duplicates with the service key', async () => {
  const calls = [];
  const fetchFn = async (url, init) => { calls.push({ url, init }); return { ok:true, status:201 }; };
  const rows = Array.from({ length:1500 }, (_, i) => ({ symbol:`S${i}`, trade_date:DATE }));
  const r = await archive.upsertDaily(rows, { fetchFn, env:{ SUPABASE_URL:'https://x.supabase.co/', SUPABASE_SERVICE_ROLE_KEY:'k' } });
  assert.equal(r.written, 1500);
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /idx_daily_flow\?on_conflict=symbol,trade_date$/);
  assert.match(calls[0].init.headers.Prefer, /merge-duplicates/);
});

test('recordSession stores IDX rows and skips a source that returned another date', async () => {
  const written = [];
  const deps = { ipotEnabled:false, upsertDaily:async (rows) => { written.push(...rows); return { ok:true, written:rows.length }; } };
  const ok = await recordSession({ date:DATE, deps:{ ...deps, getStockSummaryForDate:async () => [{ symbol:'BBCA', close:1, foreignBuy:2, foreignSell:1, tradeDate:DATE }] } });
  assert.equal(ok.idx.status, 'ok');
  assert.equal(written[0].net_foreign, 1);
  const stale = await recordSession({ date:DATE, deps:{ ...deps, getStockSummaryForDate:async () => [{ symbol:'BBCA', close:1, tradeDate:'2026-11-27' }] } });
  assert.equal(stale.idx.status, 'date_mismatch');
  assert.equal(written.length, 1);
});

test('recordSession reports source failure and non-trading days', async () => {
  const fail = await recordSession({ date:DATE, deps:{ ipotEnabled:false, getStockSummaryForDate:async () => { throw new Error('HTTP 403'); } } });
  assert.deepEqual(fail.idx, { status:'source_failed', error:'HTTP 403' });
  const sat = await recordSession({ date:'2026-11-28', deps:{ ipotEnabled:false } });
  assert.equal(sat.idx.status, 'not_trading_day');
});

test('recordSession archives IPOT broker rows when enabled', async () => {
  const brokers = [];
  const r = await recordSession({ date:DATE, deps:{
    ipotEnabled:true,
    getStockSummaryForDate:async () => { throw new Error('HTTP 403'); },
    brokerSymbols:['BBCA'],
    getSessionFlow:async () => ({ flow:{ value:1e9, foreignBuy:3e8, foreignSell:1e8, rounded:false }, summary:{ buyers:[{ rank:1, code:'YP', value:5e8 }], sellers:[], rounded:false } }),
    upsertBrokers:async (rows) => { brokers.push(...rows); return { ok:true, written:rows.length }; },
    upsertDaily:async (rows) => ({ ok:true, written:rows.length }),
  } });
  assert.equal(r.ipot.status, 'ok');
  assert.equal(brokers.length, 1);
  assert.equal(r.ipot.written, 2);
});

test('flow-record endpoint is fail-closed', async () => {
  const handler = require('../api/flow-record');
  const res = { code:0, body:null, headers:{}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  const prevW = process.env.API_WRITE_KEY, prevC = process.env.CRON_SECRET;
  process.env.API_WRITE_KEY = 'w'.repeat(20); process.env.CRON_SECRET = 'c'.repeat(20);
  await handler({ method:'GET', headers:{ authorization:'Bearer wrong-wrong-wrong-wrong' }, query:{} }, res);
  assert.equal(res.code, 401);
  await handler({ method:'GET', headers:{ authorization:`Bearer ${'c'.repeat(20)}` }, query:{ date:'bad' } }, res);
  assert.equal(res.code, 400);
  process.env.API_WRITE_KEY = prevW ?? ''; process.env.CRON_SECRET = prevC ?? '';
});

test('backfillStep walks back from the cursor and stops on source failure', async () => {
  const { backfillStep } = require('../lib/runtime/flowRecorder');
  let cursor = '2026-12-02';
  const seen = [];
  const deps = {
    readCursor:async () => cursor,
    writeCursor:async (_, d) => { cursor = d; return { ok:true }; },
    sleep:async () => {},
    upsertDaily:async (rows) => ({ ok:true, written:rows.length }),
    getStockSummaryForDate:async (d) => { seen.push(d); if (d === '2026-11-26') throw new Error('HTTP 403'); return [{ symbol:'BBCA', close:1, tradeDate:d }]; },
  };
  const r = await backfillStep({ maxDays:6, pauseMs:0, deps });
  assert.deepEqual(seen, ['2026-12-01', '2026-11-30', '2026-11-27', '2026-11-26']);
  assert.equal(r.stopped, 'source_failed');
  assert.equal(cursor, '2026-11-27');
  const floor = await backfillStep({ maxDays:3, pauseMs:0, floor:'2026-11-27', deps:{ ...deps, readCursor:async () => '2026-11-27' } });
  assert.equal(floor.stopped, 'reached_floor');
});

test('sb_secret keys go only in apikey header (Bearer would 401)', async () => {
  const { createSupabaseKv } = require('../lib/store/supabaseKv');
  let seen;
  const kv = createSupabaseKv({ env:{ STOCKBIT_KV_URL:'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY:'sb_secret_abc' }, fetchFn:async (u, o) => { seen = o.headers; return { ok:true, json:async () => null }; } });
  await kv.get('stockbit:a');
  assert.equal(seen.apikey, 'sb_secret_abc');
  assert.equal(seen.Authorization, undefined);
});
