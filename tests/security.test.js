'use strict';

process.env.TV_CHART_DISABLED = '1'; // keep tests off the live TradingView socket

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.API_WRITE_KEY = 'test-write-key-0123456789';
process.env.NTFY_TOPIC = 'secret-topic';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';

const alert = require('../api/alert');
const flow = require('../api/flow-upload');
const scan = require('../api/scan');
const { rateLimit, debugAllowed } = require('../lib/utils/security');

function call(handler, { method = 'POST', body, headers = {}, query = {} } = {}) {
  return new Promise((resolve, reject) => {
    const res = {
      headers:{}, statusCode:200,
      setHeader(k, v) { this.headers[k] = v; },
      status(c) { this.statusCode = c; return this; },
      json(b) { resolve({ statusCode:this.statusCode, body:b, headers:this.headers }); },
      end() { resolve({ statusCode:this.statusCode, body:null, headers:this.headers }); },
    };
    Promise.resolve(handler({ method, body, headers, query }, res)).catch(reject);
  });
}

const KEY = { 'x-api-key':'test-write-key-0123456789' };
const goodAlert = { symbol:'BBCA', action:'STRONG_BUY', score:90, confidence:80, price:9500, changePct:2 };
const goodRows = { rows:[{ symbol:'BBCA', tradeDate:'2026-06-10', netBuy:100 }] };

test('write endpoints reject missing/wrong key', async () => {
  for (const handler of [alert, flow]) {
    assert.equal((await call(handler, { body:goodAlert })).statusCode, 401);
    assert.equal((await call(handler, { body:goodAlert, headers:{ 'x-api-key':'wrong-key-wrong-key' } })).statusCode, 401);
  }
});

test('write endpoints fail closed when API_WRITE_KEY unset or too short', async () => {
  const saved = process.env.API_WRITE_KEY;
  for (const value of [undefined, 'short']) {
    if (value === undefined) delete process.env.API_WRITE_KEY; else process.env.API_WRITE_KEY = value;
    const r = await call(alert, { body:goodAlert, headers:KEY });
    assert.equal(r.statusCode, 503);
    assert.equal(r.body.error, 'AUTH_NOT_CONFIGURED');
  }
  process.env.API_WRITE_KEY = saved;
});

test('bearer token accepted', async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = async () => ({ ok:true });
  const r = await call(alert, { body:goodAlert, headers:{ authorization:'Bearer test-write-key-0123456789' } });
  globalThis.fetch = orig;
  assert.equal(r.statusCode, 200);
});

test('alert does not leak topic and sanitizes input', async () => {
  const orig = globalThis.fetch;
  let sent;
  globalThis.fetch = async (url, opts) => { sent = opts; return { ok:true }; };
  const r = await call(alert, { body:{ ...goodAlert, reasons:['ok\r\nX-Evil: 1', 'é漢字'] }, headers:KEY });
  globalThis.fetch = orig;
  assert.equal(r.statusCode, 200);
  assert.equal(JSON.stringify(r.body).includes('secret-topic'), false);
  assert.equal(/[\r\n]/.test(sent.headers.Title), false);
  assert.equal(/[\r\n]/.test(sent.body.split('\n').slice(1).join('')), false);
});

test('alert rejects invalid symbol/action and oversized body', async () => {
  assert.equal((await call(alert, { body:{ symbol:'BB CA<', action:'STRONG_BUY' }, headers:KEY })).statusCode, 400);
  assert.equal((await call(alert, { body:{ symbol:'BBCA', action:'EVIL' }, headers:KEY })).statusCode, 400);
  assert.equal((await call(alert, { body:JSON.stringify({ symbol:'BBCA', action:'BUY', reasons:'x'.repeat(20000) }), headers:KEY })).statusCode, 413);
});

test('flow-upload: cap rows, validate symbols, hide upstream errors', async () => {
  const many = { rows:Array.from({ length:5001 }, () => ({ symbol:'BBCA', tradeDate:'2026-06-10' })) };
  assert.equal((await call(flow, { body:many, headers:KEY })).statusCode, 413);
  const bad = await call(flow, { body:{ rows:[{ symbol:"BBCA';drop", tradeDate:'2026-06-10' }] }, headers:KEY });
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.body.error, 'NO_VALID_ROWS');
  const orig = globalThis.fetch;
  globalThis.fetch = async () => ({ ok:false, status:500, text: async () => 'SECRET_SCHEMA_DETAILS' });
  const up = await call(flow, { body:goodRows, headers:KEY });
  globalThis.fetch = orig;
  assert.equal(up.statusCode, 502);
  assert.equal(JSON.stringify(up.body).includes('SECRET_SCHEMA_DETAILS'), false);
});

test('flow-upload: no wildcard CORS, allowlisted origin echoed', async () => {
  const none = await call(flow, { method:'OPTIONS', headers:{ origin:'https://evil.example' } });
  assert.equal(none.headers['Access-Control-Allow-Origin'], undefined);
  process.env.ALLOWED_ORIGINS = 'https://good.example';
  const ok = await call(flow, { method:'OPTIONS', headers:{ origin:'https://good.example' } });
  delete process.env.ALLOWED_ORIGINS;
  assert.equal(ok.headers['Access-Control-Allow-Origin'], 'https://good.example');
});

test('rateLimit blocks after max within window then recovers', () => {
  const k = `t:${Math.random()}`;
  assert.equal(rateLimit(k, 2, 1000, 0).allowed, true);
  assert.equal(rateLimit(k, 2, 1000, 10).allowed, true);
  const blocked = rateLimit(k, 2, 1000, 20);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);
  assert.equal(rateLimit(k, 2, 1000, 1500).allowed, true);
});

test('debug mode is disabled in production unless ALLOW_DEBUG=1', async () => {
  const env = { v:process.env.VERCEL_ENV, a:process.env.ALLOW_DEBUG };
  process.env.VERCEL_ENV = 'production';
  delete process.env.ALLOW_DEBUG;
  assert.equal(debugAllowed(), false);
  const r = await call(scan, { method:'GET', query:{ symbols:'BBCA', debug:'1', forceProviderFail:'1' } });
  assert.equal(r.body.diagnostics.debugFlags, null);
  process.env.ALLOW_DEBUG = '1';
  assert.equal(debugAllowed(), true);
  if (env.v === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = env.v;
  if (env.a === undefined) delete process.env.ALLOW_DEBUG; else process.env.ALLOW_DEBUG = env.a;
});

test('auth-check validates key and reports integrations without secrets', async () => {
  const check = require('../api/auth-check');
  assert.equal((await call(check, { body:{} })).statusCode, 401);
  const ok = await call(check, { body:{}, headers:KEY });
  assert.equal(ok.statusCode, 200);
  assert.equal(typeof ok.body.ntfyConfigured, 'boolean');
  assert.equal(JSON.stringify(ok.body).includes('secret-topic'), false);
});
