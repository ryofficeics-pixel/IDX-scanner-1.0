'use strict';

process.env.TV_CHART_DISABLED = '1'; // keep tests off the live TradingView socket

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const holidays = require('../lib/market/holidays');
const { sessionContext, inMorningBuyWindow } = require('../lib/market/idxSession');
const ipot = require('../lib/providers/ipotProvider');
const bandar = require('../lib/engine/bandar');
const { collectIpotFlow } = require('../lib/providers/ipotFlow');
const universe = require('../data/idx-symbols.json');

const fx = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', 'ipot', name), 'utf8');

test('holidays: listed holiday, weekend and normal day', () => {
  assert.equal(holidays.isTradingDay('2026-12-25'), false);
  assert.equal(holidays.isTradingDay('2026-12-26'), false);
  assert.equal(holidays.isTradingDay('2026-12-28'), true);
  assert.equal(holidays.isTradingDay('2026-12-24'), false); // cuti bersama
  assert.equal(holidays.previousTradingDay('2026-12-28'), '2026-12-23');
  assert.equal(holidays.nextTradingDay('2026-12-23'), '2026-12-28');
});

test('latestSession switches at 16:15 WIB and skips holidays', () => {
  assert.equal(holidays.latestSession(new Date('2026-12-23T08:00:00Z')), '2026-12-22'); // 15:00 WIB
  assert.equal(holidays.latestSession(new Date('2026-12-23T09:30:00Z')), '2026-12-23'); // 16:30 WIB
  assert.equal(holidays.latestSession(new Date('2026-12-25T03:00:00Z')), '2026-12-23'); // holiday
});

test('session is CLOSED on an IDX holiday during market hours', () => {
  const noon = new Date('2026-12-25T03:00:00Z'); // Friday 10:00 WIB, Christmas
  const s = sessionContext(noon);
  assert.equal(s.status, 'CLOSED');
  assert.equal(s.closedReason, 'HOLIDAY');
  assert.equal(inMorningBuyWindow(noon), false);
  assert.equal(sessionContext(new Date('2026-12-28T02:30:00Z')).status, 'MORNING');
});

test('ipot parser matches recorded BBCA 2026-10-14 pages', () => {
  const all = ipot.parse(fx('brokersummary_bbca_20261014.html'));
  const foreign = ipot.parse(fx('brokersummary_bbca_20261014_foreign.html'));
  assert.equal(all.totalValue, 1.1e12);
  assert.equal(all.foreignNetValue, 216.6e9);
  assert.equal(all.buyers.length, 10);
  const day = ipot.foreignDay('2026-10-14', all, foreign);
  assert.equal(day.netBuy, 216.6e9);
  assert.equal(day.foreignBuy - day.foreignSell, day.netBuy);
  assert.equal(day.rounded, true);
});

test('ipot: invalid code and no-trade pages yield no flow', () => {
  assert.equal(ipot.parse(fx('brokersummary_zzzz_invalid.html')).invalid, true);
  const none = ipot.parse(fx('brokersummary_bbca_20261017_no_trades.html'));
  assert.equal(ipot.foreignDay('2026-10-17', none, none), null);
  assert.throws(() => ipot.parse('<html>blocked</html>'), /IPOT_UNEXPECTED_PAGE/);
  assert.throws(() => ipot.url('BB CA;', '2026-10-14'), /INVALID_SYMBOL/);
  assert.throws(() => ipot.url('BBCA', '10/14/2026'), /INVALID_DATE/);
});

test('ipot number() understands abbreviations', () => {
  assert.deepEqual(ipot.number('1.6 M'), { v: 1.6e6, rounded: true });
  assert.deepEqual(ipot.number('687,067'), { v: 687067, rounded: false });
  assert.equal(ipot.number(''), null);
  assert.equal(ipot.number('n/a'), null);
});

test('bandar tiers and phase', () => {
  const all = ipot.parse(fx('brokersummary_bbca_20261014.html'));
  const r = bandar.analyze(all, { changePct: 1 });
  assert.equal(r.signal, 'accumulation');
  assert.equal(r.phase, 'quiet_accumulation');
  assert.equal(bandar.analyze(all, { changePct: 3 }).phase, 'markup');
  assert.equal(bandar.signal(-20), 'big_distribution');
  assert.equal(bandar.signal(0), 'neutral');
  assert.equal(bandar.analyze({ invalid: true, buyers: [], sellers: [] }), null);
});

test('fetchPage retries spurious 404 then succeeds, fails closed otherwise', async () => {
  let calls = 0;
  const html = await ipot.fetchPage('https://x', { pauseMs: 1, fetchFn: async () => (++calls < 3 ? { status: 404, ok: false } : { status: 200, ok: true, text: async () => 'ok' }) });
  assert.equal(html, 'ok');
  assert.equal(calls, 3);
  await assert.rejects(ipot.fetchPage('https://x', { pauseMs: 1, fetchFn: async () => ({ status: 500, ok: false }) }), /IPOT_HTTP_500/);
});

test('collectIpotFlow: only symbols lacking flow, bounded, degrades on errors', async () => {
  const quotes = [
    { symbol: 'AAAA', volume: 10, lastPrice: 100 },
    { symbol: 'BBBB', volume: 1000, lastPrice: 100 },
    { symbol: 'CCCC', volume: 500, lastPrice: 100 },
    { symbol: 'DDDD', volume: 1, lastPrice: 1 },
  ];
  const idxFlow = new Map([['AAAA', { netBuy: 5 }]]);
  const asked = [];
  const all = ipot.parse(fx('brokersummary_bbca_20261014.html'));
  const foreign = ipot.parse(fx('brokersummary_bbca_20261014_foreign.html'));
  const getSessionFlow = async (symbol, date) => {
    asked.push(symbol);
    if (symbol === 'CCCC') throw new Error('boom');
    return { flow: ipot.foreignDay(date, all, foreign), summary: all };
  };
  const r = await collectIpotFlow(quotes, idxFlow, new Date('2026-12-28T10:00:00Z'), { limit: 2, getSessionFlow });
  assert.deepEqual(asked.sort(), ['BBBB', 'CCCC']);
  assert.equal(r.flows.size, 1);
  assert.equal(r.flows.get('BBBB').flow.source, 'ipot');
  assert.equal(r.date, '2026-12-28'); // 17:00 WIB, session over
  assert.ok(r.flows.get('BBBB').bandar);
  assert.deepEqual(r.errors, ['CCCC:boom']);
  assert.equal(r.attempted, 2);
});

test('universe has unique, well-formed symbols', () => {
  const symbols = universe.map((r) => r.symbol);
  assert.equal(new Set(symbols).size, symbols.length);
  assert.ok(symbols.every((s) => /^[A-Z0-9]{2,6}$/.test(s)));
  assert.ok(symbols.length >= 950);
});

test('collectIpotFlow reports why flow is missing', async () => {
  const none = ipot.parse(fx('brokersummary_bbca_20261017_no_trades.html'));
  const traded = ipot.parse(fx('brokersummary_bbca_20261014.html'));
  const quotes = [{ symbol: 'AAAA', volume: 3, lastPrice: 1 }, { symbol: 'BBBB', volume: 2, lastPrice: 1 }, { symbol: 'CCCC', volume: 1, lastPrice: 1 }];
  const getSessionFlow = async (symbol) => {
    if (symbol === 'AAAA') return { flow: null, summary: none, foreign: none };
    if (symbol === 'BBBB') return { flow: null, summary: traded, foreign: none };
    throw new Error('IPOT_HTTP_403');
  };
  const r = await collectIpotFlow(quotes, new Map(), new Date('2026-12-02T10:00:00Z'), { getSessionFlow, concurrency: 1 });
  assert.equal(r.flows.size, 0);
  assert.deepEqual(r.errors, ['AAAA:NO_TRADES_PUBLISHED', 'BBBB:FOREIGN_PAGE_EMPTY', 'CCCC:IPOT_HTTP_403']);
});

test('collectIpotFlow keeps flows already collected when a later request hangs past the budget', async () => {
  const quotes = [{ symbol:'FAST', volume:2, lastPrice:1 }, { symbol:'HANG', volume:1, lastPrice:1 }];
  const flow = { tradeDate:'2026-12-24', foreignBuy:1, foreignSell:0, netBuy:1, rounded:false };
  const getSessionFlow = (symbol) => (symbol === 'HANG' ? new Promise(() => {})
    : Promise.resolve({ flow, summary:{ buyers:[], sellers:[] }, foreign:null }));
  const started = Date.now();
  const r = await collectIpotFlow(quotes, new Map(), new Date('2026-12-28T10:00:00Z'), { concurrency:1, budgetMs:800, getSessionFlow });
  assert.ok(Date.now() - started < 2000);
  assert.ok(r.flows.has('FAST'));
  assert.ok(r.errors.some((e) => e.startsWith('HANG:IPOT_REQUEST_TIMEOUT')));
});
