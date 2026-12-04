import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createGatewayServer } from '../src/app.js';
import { createBarsService, normalizeBar, internals } from '../src/bars.js';

const TOKEN = 'test-token-that-is-longer-than-thirty-two-characters';
const config = { token:TOKEN, rateLimitPerMinute:30, brokerPeriod:'LAST_7_DAYS' };

test('bars service normalizes rows, clamps count and reports per-symbol failures', async () => {
  const calls = [];
  const bars = createBarsService({ getBars:async (opts) => {
    calls.push(opts);
    if (opts.symbol === 'BAD') { const e = new Error('x'); e.status = 401; throw e; }
    return { bars:[{ date:'2026-12-03', open:10, high:12, low:9, close:11, volume:100, netForeign:-5 }, { date:'2026-12-04', open:0, high:0, low:0, close:0 }] };
  } });
  const result = await bars(['BBCA', 'BAD'], 9999);
  assert.equal(calls[0].bars, internals.MAX_BARS);
  assert.deepEqual(result.bars.BBCA, [{ date:'2026-12-03', open:10, high:12, low:9, close:11, volume:100, netForeign:-5 }]);
  assert.deepEqual(result.errors, ['BAD:STOCKBIT_AUTH_FAILED']);
  assert.equal(normalizeBar({ date:'bad', open:1, high:1, low:1, close:1 }), null);
});

test('/v1/bars requires auth and returns bars', async () => {
  const server = createGatewayServer({ config, enrich:async () => ({ enrichments:{}, errors:[] }),
    bars:async (symbols) => ({ bars:Object.fromEntries(symbols.map((s) => [s, [{ date:'2026-12-03', open:1, high:1, low:1, close:1, volume:1, netForeign:null }]])), errors:[], barsRequested:260 }) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const denied = await fetch(`${base}/v1/bars`, { method:'POST', headers:{ 'content-type':'application/json' }, body:'{"symbols":["BBCA"]}' });
    assert.equal(denied.status, 401);
    const ok = await fetch(`${base}/v1/bars`, { method:'POST', headers:{ 'content-type':'application/json', authorization:`Bearer ${TOKEN}` }, body:'{"symbols":["bbca"],"bars":260}' });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.bars.BBCA.length, 1);
    assert.equal(body.meta.interval, '1d');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('quotes service normalizes real-time prices and /v1/quotes allows up to 60 symbols', async () => {
  const { createQuotesService, normalizeRealtimeQuote } = await import('../src/quotes.js');
  assert.equal(normalizeRealtimeQuote({ price:'0' }), null);
  const quotes = createQuotesService({ getQuote:async (s) => (s === 'BAD' ? Promise.reject(Object.assign(new Error('x'), { status:429 })) : { price:'6,075', change:'25', percentage:'0.41', bestBid:{ price:'6050' }, bestOffer:{ price:'6075' } }) });
  const result = await quotes(['BBCA', 'BAD']);
  assert.deepEqual({ ...result.quotes.BBCA, fetchedAt:undefined }, { price:6075, change:25, changePct:0.41, bid:6050, offer:6075, fetchedAt:undefined });
  assert.deepEqual(result.errors, ['BAD:STOCKBIT_RATE_LIMITED']);
  const server = createGatewayServer({ config, enrich:async () => ({ enrichments:{}, errors:[] }), quotes });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const symbols = Array.from({ length:61 }, (_, i) => `S${i}`);
    const tooMany = await fetch(`${base}/v1/quotes`, { method:'POST', headers:{ 'content-type':'application/json', authorization:`Bearer ${TOKEN}` }, body:JSON.stringify({ symbols }) });
    assert.equal(tooMany.status, 400);
    const ok = await fetch(`${base}/v1/quotes`, { method:'POST', headers:{ 'content-type':'application/json', authorization:`Bearer ${TOKEN}` }, body:'{"symbols":["BBCA"]}' });
    assert.equal((await ok.json()).quotes.BBCA.price, 6075);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
