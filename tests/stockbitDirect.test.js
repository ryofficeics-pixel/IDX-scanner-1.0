'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createClient, configurationStatus, parseRefresh, KEY } = require('../lib/providers/stockbitDirect');

function fakeRedis() {
  const data = new Map();
  return {
    data,
    async get(k) { return data.has(k) ? data.get(k) : null; },
    async set(k, v, opts = {}) { if (opts.nx && data.has(k)) return null; data.set(k, v); return 'OK'; },
    async del(...keys) { for (const k of keys) data.delete(k); return keys.length; },
  };
}
const jwt = (exp) => `h.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.s`;
const json = (status, body) => ({ status, ok:status >= 200 && status < 300, json:async () => body });

function stockbitServer({ refreshStatus = 200, quoteStatus = [200] } = {}) {
  const calls = [];
  let n = 0;
  let quoteCall = 0;
  const fetchFn = async (url, opts) => {
    calls.push([url, opts.headers.authorization]);
    if (url.endsWith('/login/refresh')) {
      n += 1;
      if (refreshStatus !== 200) return json(refreshStatus, {});
      return json(200, { data:{ data:{ token_data:{ access:{ token:`access-${n}`, expired_at:String(Math.floor(Date.now() / 1000) + 3600) }, refresh:{ token:`refresh-${n}` } } } } });
    }
    const status = quoteStatus[Math.min(quoteCall++, quoteStatus.length - 1)];
    return json(status, { data:{ price:'6,075', change:'25', percentage:'0.41', orderbook:{ bid:{ price:'6050' }, offer:{ price:'6075' } } } });
  };
  return { fetchFn, calls };
}

test('configuration requires the seed token and Redis', () => {
  assert.equal(configurationStatus({}).status, 'disabled');
  assert.equal(configurationStatus({ STOCKBIT_REFRESH_TOKEN:'x' }).status, 'redis_missing');
  assert.equal(configurationStatus({ STOCKBIT_REFRESH_TOKEN:'x', UPSTASH_REDIS_REST_URL:'https://u.upstash.io', UPSTASH_REDIS_REST_TOKEN:'t' }).configured, true);
});

test('parseRefresh reads nested token_data and falls back to JWT exp', () => {
  const r = parseRefresh({ data:{ access_token:jwt(2000000000), refresh_token:'r2' } });
  assert.equal(r.refresh, 'r2');
  assert.equal(r.exp, 2000000000);
  assert.throws(() => parseRefresh({ data:{} }), /MALFORMED/);
});

test('seeds from env, refreshes once, persists the rotated refresh token, reuses access', async () => {
  const redis = fakeRedis();
  const { fetchFn, calls } = stockbitServer();
  const client = createClient({ redis, fetchFn, env:{ STOCKBIT_REFRESH_TOKEN:'seed-1' } });
  const first = await client.getRealtimeQuotes(['BBCA', 'tlkm.jk', 'bad symbol']);
  assert.deepEqual(Object.keys(first.quotes).sort(), ['BBCA', 'TLKM']);
  assert.equal(first.quotes.BBCA.price, 6075);
  assert.equal(first.quotes.BBCA.bid, 6050);
  assert.deepEqual(calls[0], ['https://exodus.stockbit.com/login/refresh', 'Bearer seed-1']);
  assert.equal(redis.data.get(KEY.refresh), 'refresh-1');
  await client.getRealtimeQuotes(['BBCA']);
  assert.equal(calls.filter(([u]) => u.endsWith('/login/refresh')).length, 1, 'cached access reused');
  assert.equal(redis.data.get(KEY.lock), undefined, 'lock released');
});

test('rotated token is not overwritten by the unchanged env seed; a new seed re-bootstraps', async () => {
  const redis = fakeRedis();
  const { fetchFn } = stockbitServer();
  const env = { STOCKBIT_REFRESH_TOKEN:'seed-1' };
  await createClient({ redis, fetchFn, env }).getRealtimeQuotes(['BBCA']);
  redis.data.delete(KEY.access);
  const second = stockbitServer();
  await createClient({ redis, fetchFn:second.fetchFn, env }).getRealtimeQuotes(['BBCA']);
  assert.equal(second.calls[0][1], 'Bearer refresh-1');
  const third = stockbitServer();
  await createClient({ redis, fetchFn:third.fetchFn, env:{ STOCKBIT_REFRESH_TOKEN:'seed-2' } }).getRealtimeQuotes(['BBCA']);
  assert.equal(third.calls[0][1], 'Bearer seed-2');
});

test('concurrent instances refresh only once', async () => {
  const redis = fakeRedis();
  const { fetchFn, calls } = stockbitServer();
  const env = { STOCKBIT_REFRESH_TOKEN:'seed-1' };
  const sleep = (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5)));
  await Promise.all([1, 2, 3].map(() => createClient({ redis, fetchFn, env, sleep }).getRealtimeQuotes(['BBCA'])));
  assert.equal(calls.filter(([u]) => u.endsWith('/login/refresh')).length, 1);
});

test('dead refresh token is reported and not retried until a new seed', async () => {
  const redis = fakeRedis();
  const { fetchFn, calls } = stockbitServer({ refreshStatus:401 });
  const client = createClient({ redis, fetchFn, env:{ STOCKBIT_REFRESH_TOKEN:'seed-1' } });
  assert.deepEqual((await client.getRealtimeQuotes(['BBCA'])).errors, ['STOCKBIT_SESSION_EXPIRED']);
  assert.deepEqual((await client.getRealtimeQuotes(['BBCA'])).errors, ['STOCKBIT_SESSION_EXPIRED']);
  assert.equal(calls.length, 1);
});

test('a rejected access token forces one refresh and retries', async () => {
  const redis = fakeRedis();
  const { fetchFn, calls } = stockbitServer({ quoteStatus:[401, 200] });
  const r = await createClient({ redis, fetchFn, env:{ STOCKBIT_REFRESH_TOKEN:'seed-1' } }).getRealtimeQuotes(['BBCA'], { concurrency:1 });
  assert.equal(r.quotes.BBCA.price, 6075);
  assert.equal(calls.filter(([u]) => u.endsWith('/login/refresh')).length, 2);
  assert.equal(redis.data.get(KEY.refresh), 'refresh-2');
});

test('redisEnv accepts Vercel KV names and ignores a rediss:// REDIS_URL', () => {
  const { redisEnv } = require('../lib/config/redisEnv');
  assert.deepEqual(redisEnv({ KV_REST_API_URL:'https://x.upstash.io', KV_REST_API_TOKEN:'t', REDIS_URL:'rediss://default:p@x.upstash.io:6379' }),
    { url:'https://x.upstash.io', token:'t', configured:true });
  assert.equal(redisEnv({ REDIS_URL:'rediss://x:6379', REDIS_TOKEN:'t' }).configured, false);
  assert.equal(configurationStatus({ STOCKBIT_REFRESH_TOKEN:'x', KV_REST_API_URL:'https://x.upstash.io', KV_REST_API_TOKEN:'t' }).configured, true);
});

test('Supabase KV adapter maps get/set(nx,px|ex)/del onto the stockbit_kv RPC', async () => {
  const { createSupabaseKv, supabaseKvEnv } = require('../lib/store/supabaseKv');
  assert.equal(supabaseKvEnv({ STOCKBIT_KV_URL:'https://x.supabase.co', STOCKBIT_KV_KEY:'k', STOCKBIT_KV_SECRET:'short' }).configured, false);
  const bodies = [];
  const env = { STOCKBIT_KV_URL:'https://x.supabase.co/', STOCKBIT_KV_KEY:'pub', STOCKBIT_KV_SECRET:'s'.repeat(64) };
  const kv = createSupabaseKv({ env, fetchFn:async (url, opts) => { bodies.push([url, opts.headers.apikey, JSON.parse(opts.body)]); return { ok:true, json:async () => 'OK' }; } });
  await kv.set('stockbit:a', 'v', { nx:true, px:1500 });
  await kv.set('stockbit:b', 'v', { ex:30 });
  await kv.del('stockbit:a', 'stockbit:b');
  assert.equal(bodies[0][0], 'https://x.supabase.co/rest/v1/rpc/stockbit_kv');
  assert.equal(bodies[0][1], 'pub');
  assert.deepEqual(bodies[0][2], { p_secret:'s'.repeat(64), p_op:'set', p_key:'stockbit:a', p_value:'v', p_nx:true, p_ttl_ms:1500 });
  assert.equal(bodies[1][2].p_ttl_ms, 30000);
  assert.deepEqual(bodies.slice(2).map((b) => b[2].p_op), ['del', 'del']);
  assert.equal(configurationStatus({ STOCKBIT_REFRESH_TOKEN:'x', ...env }).configured, true);
  const svc = [];
  const viaService = createSupabaseKv({ env:{ STOCKBIT_KV_URL:'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY:'eyJsvc' },
    fetchFn:async (url, opts) => { svc.push(opts); return { ok:true, json:async () => null }; } });
  await viaService.get('stockbit:a');
  assert.equal(svc[0].headers.Authorization, 'Bearer eyJsvc');
  assert.equal(JSON.parse(svc[0].body).p_secret, null);
});
