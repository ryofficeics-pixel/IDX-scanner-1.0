'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const of = require('../lib/engine/orderFlow');

const raw = (n) => ({ raw:String(n), formatted:String(n) });

test('trade book -> HAKA/HAKI totals, VWAPs and POC', () => {
  const book = of.parseTradeBook({ data:{ book:[
    { price:raw(322), buy:{ lot:raw(1000), value:raw(32200000) }, sell:{ lot:raw(3000), value:raw(96600000) }, total:{ lot:raw(4000) } },
    { price:raw(330), buy:{ lot:raw(5000), value:raw(165000000) }, sell:{ lot:raw(500), value:raw(16500000) }, total:{ lot:raw(5500) } },
  ] } });
  assert.equal(book.hakaValue, 197200000);
  assert.equal(book.hakiValue, 113100000);
  assert.equal(book.poc, 330);
  assert.ok(book.vwapHaka > book.vwapHaki);
  assert.equal(book.levels[0].price, 330);
});

test('unknown trade book shape returns null instead of guessing', () => {
  assert.equal(of.parseTradeBook({ data:{ something:[] } }), null);
  assert.equal(of.parseTradeBook(null), null);
});

test('opening tape keeps only valid sided prints for the symbol, sorted, with running CVD', () => {
  const tape = of.parseOpeningTape({ data:{ date:'2026-12-03', running_trade:[
    { time:'09:00:05', code:'SMIL', action:'sell', price:raw(322), lot:raw(100), value:raw(3220000) },
    { time:'09:00:01', code:'SMIL', action:'buy', price:raw(322), lot:raw(13400), value:raw(431480000) },
    { time:'09:00:02', code:'ZONE', action:'buy', price:raw(100), lot:raw(1), value:raw(10000) },
    { time:'09:00:03', code:'SMIL', action:'unknown', price:raw(322), lot:raw(1) },
  ] } }, 'SMIL');
  assert.equal(tape.count, 2);
  assert.equal(tape.prints[0].side, 'HAKA');
  assert.equal(tape.cvd, 431480000 - 3220000);
  assert.equal(tape.bigHaka, 431480000);
  assert.equal(tape.date, '2026-12-03');
});

test('minute chart parses price path and value-series brokers', () => {
  const m = of.parseMinuteChart({ data:{ price_chart_data:[{ time:'09:00', value:raw(322), high:raw(323), low:raw(321) }],
    broker_chart_data:[{ type:'TYPE_CHART_VALUE', charts:[{ broker_code:'yp', chart:[{ value:raw(5) }, { value:raw(9) }] }] }] } });
  assert.equal(m.price[0].price, 322);
  assert.deepEqual(m.brokers[0], { broker:'YP', lastValue:9, points:2 });
});

test('orderflow endpoint validates input and needs a Stockbit session', async () => {
  const handler = require('../api/orderflow');
  const res = { code:0, body:null, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await handler({ method:'GET', headers:{}, query:{ symbol:'../x' } }, res);
  assert.equal(res.code, 400);
  const prev = process.env.STOCKBIT_REFRESH_TOKEN; delete process.env.STOCKBIT_REFRESH_TOKEN;
  await handler({ method:'GET', headers:{}, query:{ symbol:'SMIL' } }, res);
  assert.equal(res.code, 503);
  if (prev) process.env.STOCKBIT_REFRESH_TOKEN = prev;
});
