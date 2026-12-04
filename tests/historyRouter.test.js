'use strict';

process.env.TV_CHART_DISABLED = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('../lib/providers/historyRouter');
const tv = require('../lib/providers/tradingViewChartProvider');

const NOW = new Date('2026-12-04T04:25:00Z'); // Friday 11:25 WIB, morning session
const bar = (iso, close = 100) => ({ timestamp:iso, open:close, high:close + 1, low:close - 1, close, volume:1000 });
const daily = (n, close = 100) => Array.from({ length:n }, (_, i) => bar(new Date(Date.parse('2026-01-01T02:00:00Z') + i * 864e5).toISOString(), close));
const intraday = (lastIso) => [bar(new Date(Date.parse(lastIso) - 300000).toISOString()), bar(lastIso)];

function providers({ yahooDaily = {}, yahooIntraday = {}, tvRows = {}, stockbitBars = {}, stockbitConfigured = false, calls = [] }) {
  return {
    yahoo:{
      getDailyHistory:async (s) => { if (yahooDaily[s] instanceof Error) throw yahooDaily[s]; return yahooDaily[s] || []; },
      getIntradayHistory:async (s) => { if (yahooIntraday[s] instanceof Error) throw yahooIntraday[s]; return yahooIntraday[s] || []; },
    },
    tvChart:{ getBatchHistory:async (symbols, opts) => {
      calls.push(['tv', opts.timeframe, symbols]);
      return { rows:new Map(symbols.filter((s) => tvRows[`${s}:${opts.timeframe}`]).map((s) => [s, tvRows[`${s}:${opts.timeframe}`]])), errors:[] };
    } },
    stockbit:{
      configurationStatus:() => ({ configured:stockbitConfigured }),
      getDailyBars:async (symbols) => { calls.push(['stockbit', symbols]); return { bars:stockbitBars, errors:[] }; },
    },
  };
}

test('Yahoo success outside live session uses no fallbacks', async () => {
  const calls = [];
  const r = await router.getBatchHistory(['AAA'], { now:new Date('2026-12-04T12:00:00Z'), providers:providers({
    yahooDaily:{ AAA:daily(200) }, yahooIntraday:{ AAA:intraday('2026-12-04T04:15:00Z') }, calls,
  }) });
  assert.equal(r.bySymbol.AAA.dailySource, 'yahoo');
  assert.equal(r.bySymbol.AAA.intradaySource, 'yahoo');
  assert.deepEqual(calls, []);
  assert.deepEqual(r.diagnostics.failed, []);
});

test('Yahoo failure falls through to TradingView, then Stockbit for daily', async () => {
  const calls = [];
  const r = await router.getBatchHistory(['AAA', 'BBB'], { now:NOW, providers:providers({
    yahooDaily:{ AAA:new Error('HTTP 429'), BBB:new Error('HTTP 429') },
    yahooIntraday:{ AAA:new Error('HTTP 429'), BBB:new Error('HTTP 429') },
    tvRows:{ 'AAA:1D':daily(200), 'AAA:5':intraday('2026-12-04T04:10:00Z') },
    stockbitConfigured:true, stockbitBars:{ BBB:daily(200, 50) }, calls,
  }) });
  assert.equal(r.bySymbol.AAA.dailySource, 'tradingview');
  assert.equal(r.bySymbol.AAA.intradaySource, 'tradingview');
  assert.equal(r.bySymbol.BBB.dailySource, 'stockbit');
  assert.equal(r.bySymbol.BBB.intradaySource, null);
  assert.deepEqual(calls.find((c) => c[0] === 'stockbit'), ['stockbit', ['BBB']]);
  assert.deepEqual(r.diagnostics.failed, ['BBB']);
  assert.deepEqual(r.diagnostics.dailySources, { tradingview:1, stockbit:1 });
});

test('live session races TradingView intraday but keeps Yahoo when it is fresher', async () => {
  const calls = [];
  const r = await router.getBatchHistory(['AAA'], { now:NOW, providers:providers({
    yahooDaily:{ AAA:daily(200) }, yahooIntraday:{ AAA:intraday('2026-12-04T04:15:00Z') },
    tvRows:{ 'AAA:5':intraday('2026-12-04T04:10:00Z') }, calls,
  }) });
  assert.deepEqual(calls, [['tv', '5', ['AAA']]]);
  assert.equal(r.bySymbol.AAA.intradaySource, 'yahoo');
});

test('stale Yahoo intraday is replaced only by a fresher TradingView feed', async () => {
  const r = await router.getBatchHistory(['AAA', 'BBB'], { now:NOW, providers:providers({
    yahooDaily:{ AAA:daily(200), BBB:daily(200) },
    yahooIntraday:{ AAA:intraday('2026-12-04T03:00:00Z'), BBB:intraday('2026-12-04T03:00:00Z') },
    tvRows:{ 'AAA:5':intraday('2026-12-04T04:10:00Z'), 'BBB:5':intraday('2026-12-04T02:30:00Z') },
  }) });
  assert.equal(r.bySymbol.AAA.intradaySource, 'tradingview');
  assert.equal(r.bySymbol.BBB.intradaySource, 'yahoo');
});

test('too-short daily history is not accepted as a source', async () => {
  const r = await router.getBatchHistory(['AAA'], { now:NOW, providers:providers({
    yahooDaily:{ AAA:daily(10) }, yahooIntraday:{ AAA:intraday('2026-12-04T04:15:00Z') },
  }) });
  assert.equal(r.bySymbol.AAA.dailySource, null);
});

test('intraday staleness is ignored outside live sessions', () => {
  assert.equal(router.intradayStale(intraday('2026-12-03T08:00:00Z'), new Date('2026-12-04T00:30:00Z')), false);
  assert.equal(router.intradayStale(intraday('2026-12-04T03:00:00Z'), NOW), true);
  assert.equal(router.intradayStale([], NOW), true);
});

test('TradingView frames decode by length and rows validate', () => {
  const a = tv.encode('x', [1]);
  const b = tv.encode('y', ['~m~tricky']);
  assert.deepEqual(tv.decode(a + b).map((p) => JSON.parse(p).m), ['x', 'y']);
  assert.equal(tv.tvSymbol('^JKSE'), 'IDX:COMPOSITE');
  assert.equal(tv.tvSymbol('bbca.jk'), 'IDX:BBCA');
  assert.equal(tv.tvSymbol('bad symbol'), null);
  const rows = tv.toRows([{ v:[1764813600, 10, 11, 9, 10.5, 500] }, { v:[1764813900, 0, 0, 0, 0, 0] }]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].timestamp, '2025-12-04T02:00:00.000Z');
});

test('TradingView batch multiplexes sessions over one fake socket and handles errors', async () => {
  const sent = [];
  let sockets = 0;
  const factory = () => {
    sockets += 1;
    const socket = { send:(m) => sent.push(m), close:() => {} };
    setImmediate(() => {
      socket.onopen();
      const sessions = sent.map((m) => tv.decode(m)[0]).map((p) => JSON.parse(p)).filter((m) => m.m === 'resolve_symbol');
      for (const m of sessions) {
        const id = m.p[0];
        const symbol = JSON.parse(m.p[2].slice(1)).symbol;
        const reply = symbol === 'IDX:NOPE'
          ? tv.encode('symbol_error', [id, 's1', 'invalid'])
          : tv.encode('timescale_update', [id, { sds_1:{ s:[{ v:[1764813600, 10, 11, 9, 10.5, 500] }] } }]);
        socket.onmessage({ data:`~m~4~m~~h~1${reply}` });
      }
    });
    return socket;
  };
  const r = await tv.getBatchHistory(['AAA', 'NOPE'], { timeframe:'5', socketFactory:factory, timeoutMs:2000 });
  assert.equal(sockets, 1);
  assert.equal(r.rows.get('AAA').length, 1);
  assert.deepEqual(r.errors, ['NOPE:SYMBOL_ERROR']);
  assert.ok(sent.includes('~m~4~m~~h~1'), 'heartbeat echoed');
});

test('TradingView batch times out cleanly', async () => {
  const r = await tv.getBatchHistory(['AAA'], { socketFactory:() => ({ send:() => {}, close:() => {} }), timeoutMs:1000 });
  assert.deepEqual(r.errors, ['AAA:TV_CHART_TIMEOUT']);
});

test('TradingView retries symbols lost to a stalled socket on a fresh socket', async () => {
  let sockets = 0;
  const factory = () => {
    sockets += 1;
    const sent = [];
    const socket = { send:(m) => sent.push(m), close:() => {} };
    if (sockets === 1) return socket; // stalls
    setImmediate(() => {
      socket.onopen();
      for (const m of sent.map((x) => JSON.parse(tv.decode(x)[0])).filter((x) => x.m === 'resolve_symbol')) {
        socket.onmessage({ data:tv.encode('timescale_update', [m.p[0], { sds_1:{ s:[{ v:[1764813600, 10, 11, 9, 10.5, 500] }] } }]) });
      }
    });
    return socket;
  };
  const r = await tv.getBatchHistory(['AAA', 'BBB'], { socketFactory:factory, timeoutMs:3000 });
  assert.equal(sockets, 2);
  assert.deepEqual([...r.rows.keys()].sort(), ['AAA', 'BBB']);
  assert.deepEqual(r.errors, []);
});

test('real-time overlay is verified only during continuous trading', () => {
  const { applyRealtimeQuote } = require('../lib/market/realtimeOverlay');
  const delayed = { symbol:'AAA', lastPrice:100, previousClose:95, dayHigh:101, dayLow:96, timestamp:'2026-12-04T04:15:00Z', timestampSource:'exchange', source:'tradingview' };
  const live = applyRealtimeQuote(delayed, { price:103, fetchedAt:'2026-12-04T04:25:00.000Z' }, NOW);
  assert.equal(live.lastPrice, 103);
  assert.equal(live.dayHigh, 103);
  assert.equal(live.delayedPrice, 100);
  assert.equal(live.timestampSource, 'realtime');
  assert.equal(live.timestamp, '2026-12-04T04:25:00.000Z');
  const lunch = applyRealtimeQuote(delayed, { price:103 }, new Date('2026-12-04T05:00:00Z'));
  assert.equal(lunch.timestampSource, 'exchange');
  assert.equal(lunch.timestamp, delayed.timestamp);
  assert.equal(applyRealtimeQuote(delayed, { price:0 }, NOW), delayed);
});
