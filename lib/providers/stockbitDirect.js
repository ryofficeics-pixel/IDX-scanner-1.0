'use strict';

// Serverless Stockbit real-time quotes (no gateway). The user's own Stockbit session is kept in
// Upstash Redis because serverless instances share no disk.
//
// Stockbit ROTATES the refresh token on every refresh: the old one dies the moment a new pair is
// issued. So:
//   - refresh is serialized across instances with a Redis lock (SET NX PX);
//   - after taking the lock the access token is re-read (another instance may have just refreshed);
//   - the new refresh token is written BEFORE anything else uses the new access token.
// Seeding: STOCKBIT_REFRESH_TOKEN seeds Redis once. Changing that env value re-seeds (fresh login).
//
// Protocol (from stockbit-mcp 1.3.0, MIT): POST https://exodus.stockbit.com/login/refresh with
// `Authorization: Bearer <refresh>`; GET /emitten/:symbol/info with `Authorization: Bearer <access>`.

const crypto = require('node:crypto');
const { Redis } = require('@upstash/redis');
const { redisEnv } = require('../config/redisEnv');
const { createSupabaseKv, supabaseKvEnv } = require('../store/supabaseKv');

const HOST = 'https://exodus.stockbit.com';
const KEY = {
  refresh:'stockbit:session:refresh',
  access:'stockbit:session:access',
  seed:'stockbit:session:seed',
  lock:'stockbit:session:lock',
  dead:'stockbit:session:dead',
};
const SYMBOL_RE = /^[A-Z0-9]{1,12}$/;
const ACCESS_SKEW_S = 60;
const LOCK_MS = 15000;

const HEADERS = {
  accept:'application/json',
  'accept-language':'en-US,en;q=0.9',
  origin:'https://stockbit.com',
  referer:'https://stockbit.com/',
  'user-agent':'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36',
};

let redisClient = null;
function defaultRedis() {
  if (redisClient) return redisClient;
  // Supabase KV (STOCKBIT_KV_*) first, Upstash Redis otherwise.
  const kv = createSupabaseKv();
  if (kv) { redisClient = kv; return kv; }
  const { url, token, configured } = redisEnv();
  if (!configured) return null;
  redisClient = new Redis({ url, token, retry:false, signal:() => AbortSignal.timeout(2500) });
  return redisClient;
}

function configurationStatus(env = process.env) {
  const redis = supabaseKvEnv(env).configured || redisEnv(env).configured;
  const seed = String(env.STOCKBIT_REFRESH_TOKEN || '').trim();
  if (!seed) return { configured:false, status:'disabled' };
  if (!redis) return { configured:false, status:'redis_missing' };
  return { configured:true, status:'configured' };
}

function stockbitError(code, status) {
  const error = new Error(code);
  error.code = code;
  if (status) error.status = status;
  return error;
}

function decodeJwtExp(token) {
  try {
    const payload = JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString('utf8'));
    return Number.isFinite(payload.exp) ? payload.exp : null;
  } catch (_) {
    return null;
  }
}

/** Mirrors stockbit-mcp parseRefresh: several historical response shapes. */
function parseRefresh(body) {
  let d = body?.data ?? body ?? {};
  if (d && typeof d === 'object' && d.data && typeof d.data === 'object') d = d.data;
  const tokenData = d.token_data ?? d.tokenData ?? d.login?.token_data ?? d.login?.tokenData;
  const access = d.access_token ?? d.token ?? d.accessToken ?? tokenData?.access?.token;
  if (typeof access !== 'string' || !access) throw stockbitError('STOCKBIT_REFRESH_MALFORMED');
  const refresh = d.refresh_token ?? d.refreshToken ?? tokenData?.refresh?.token;
  const explicit = d.expired_at ?? d.expires_at ?? d.expiresAt ?? tokenData?.access?.expired_at ?? tokenData?.access?.expires_at;
  const parsed = typeof explicit === 'string' && !/^\d+$/.test(explicit) ? Math.floor(Date.parse(explicit) / 1000) : Number(explicit);
  const exp = Number.isFinite(parsed) && parsed > 0 ? parsed : decodeJwtExp(access);
  return { access, refresh:typeof refresh === 'string' && refresh ? refresh : null, exp:exp || Math.floor(Date.now() / 1000) + 300 };
}

const sha = (value) => crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 32);
const parseJson = (raw) => { if (raw == null) return null; if (typeof raw === 'object') return raw; try { return JSON.parse(raw); } catch (_) { return null; } };

function createClient({ redis = defaultRedis(), fetchFn = fetch, env = process.env, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  async function seedIfNeeded() {
    const seed = String(env.STOCKBIT_REFRESH_TOKEN || '').trim();
    if (!seed) throw stockbitError('STOCKBIT_NOT_CONFIGURED');
    const seedHash = sha(seed);
    const [stored, current] = await Promise.all([redis.get(KEY.seed), redis.get(KEY.refresh)]);
    if (stored === seedHash && current) return;
    // New env value (fresh login) or empty store: adopt it and forget the old session.
    await redis.set(KEY.refresh, seed);
    await redis.set(KEY.seed, seedHash);
    await redis.del(KEY.access, KEY.dead);
  }

  async function readAccess() {
    const access = parseJson(await redis.get(KEY.access));
    return access?.token && access.exp - ACCESS_SKEW_S > now() / 1000 ? access.token : null;
  }

  async function refreshLocked() {
    const refresh = await redis.get(KEY.refresh);
    if (!refresh) throw stockbitError('STOCKBIT_NOT_CONFIGURED');
    const res = await fetchFn(`${HOST}/login/refresh`, {
      method:'POST', headers:{ ...HEADERS, authorization:`Bearer ${refresh}` }, redirect:'manual', signal:AbortSignal.timeout(8000),
    });
    if (res.status === 401 || res.status === 403) {
      // The refresh token is dead (revoked, superseded by another login, or expired).
      await redis.set(KEY.dead, String(res.status), { ex:6 * 3600 });
      throw stockbitError('STOCKBIT_SESSION_EXPIRED', res.status);
    }
    if (!res.ok) throw stockbitError(`STOCKBIT_REFRESH_HTTP_${res.status}`, res.status);
    const parsed = parseRefresh(await res.json());
    // Persist the rotated refresh token first: the old one is already retired server-side.
    if (parsed.refresh) await redis.set(KEY.refresh, parsed.refresh);
    const ttl = Math.max(30, Math.floor(parsed.exp - now() / 1000));
    await redis.set(KEY.access, JSON.stringify({ token:parsed.access, exp:parsed.exp }), { ex:ttl });
    return parsed.access;
  }

  async function getAccess({ force = false } = {}) {
    if (!redis) throw stockbitError('STOCKBIT_REDIS_MISSING');
    await seedIfNeeded();
    if (await redis.get(KEY.dead)) throw stockbitError('STOCKBIT_SESSION_EXPIRED');
    if (!force) {
      const cached = await readAccess();
      if (cached) return cached;
    }
    const lockId = crypto.randomUUID();
    const deadline = now() + LOCK_MS;
    while (now() < deadline) {
      if (await redis.set(KEY.lock, lockId, { nx:true, px:LOCK_MS })) {
        try {
          // Double-check: another instance may have refreshed while we waited.
          if (!force) {
            const fresh = await readAccess();
            if (fresh) return fresh;
          }
          return await refreshLocked();
        } finally {
          if ((await redis.get(KEY.lock)) === lockId) await redis.del(KEY.lock);
        }
      }
      await sleep(250);
      const fresh = await readAccess();
      if (fresh && !force) return fresh;
    }
    throw stockbitError('STOCKBIT_LOCK_TIMEOUT');
  }

  async function getQuote(symbol, access) {
    const res = await fetchFn(`${HOST}/emitten/${encodeURIComponent(symbol)}/info`, {
      headers:{ ...HEADERS, authorization:`Bearer ${access}` }, redirect:'manual', signal:AbortSignal.timeout(5000),
    });
    if (res.status === 401) throw stockbitError('STOCKBIT_ACCESS_REJECTED', 401);
    if (res.status === 429) throw stockbitError('STOCKBIT_RATE_LIMITED', 429);
    if (!res.ok) throw stockbitError(`STOCKBIT_HTTP_${res.status}`, res.status);
    const data = (await res.json())?.data || {};
    const num = (v) => { if (v == null || v === '') return null; const n = Number(String(v).replace(/,/g, '')); return Number.isFinite(n) ? n : null; };
    const price = num(data.price);
    if (!(price > 0)) return null;
    return {
      price, change:num(data.change), changePct:num(data.percentage),
      bid:num(data.orderbook?.bid?.price), offer:num(data.orderbook?.offer?.price),
      fetchedAt:new Date(now()).toISOString(),
    };
  }

  /** Same contract as stockbitGatewayProvider.getRealtimeQuotes. */
  async function getRealtimeQuotes(symbols, { concurrency = 3, maxSymbols = 60 } = {}) {
    const requested = Array.from(new Set((symbols || []).map((s) => String(s).toUpperCase().replace(/\.JK$/, ''))))
      .filter((s) => SYMBOL_RE.test(s)).slice(0, maxSymbols);
    const quotes = {};
    const errors = [];
    if (!requested.length) return { quotes, errors };
    let access;
    try { access = await getAccess(); } catch (error) {
      // Surface storage failures (e.g. STOCKBIT_KV_HTTP_401) instead of a generic auth error.
      const code = error.code || (/^STOCKBIT_[A-Z0-9_]+$/.test(String(error.message)) ? error.message : 'STOCKBIT_AUTH_FAILED');
      return { quotes, errors:[code] };
    }
    let refreshed = false;
    let index = 0;
    let stop = false;
    const worker = async () => {
      while (!stop && index < requested.length) {
        const symbol = requested[index++];
        try {
          let row;
          try {
            row = await getQuote(symbol, access);
          } catch (error) {
            if (error.code !== 'STOCKBIT_ACCESS_REJECTED' || refreshed) throw error;
            refreshed = true;
            access = await getAccess({ force:true });
            row = await getQuote(symbol, access);
          }
          if (row) quotes[symbol] = row;
        } catch (error) {
          if (errors.length < 10) errors.push(`${symbol}:${error.code || 'STOCKBIT_SOURCE_FAILED'}`);
          if (['STOCKBIT_SESSION_EXPIRED', 'STOCKBIT_RATE_LIMITED', 'STOCKBIT_ACCESS_REJECTED'].includes(error.code)) stop = true;
        }
      }
    };
    await Promise.all(Array.from({ length:Math.min(concurrency, requested.length) }, worker));
    return { quotes, errors };
  }

  /** Authenticated read-only GET on exodus (path from a fixed allow-list in the caller). */
  async function getJson(path, params = {}) {
    if (!/^\/[a-z0-9\-/]+$/i.test(path)) throw stockbitError('STOCKBIT_BAD_PATH');
    const qs = new URLSearchParams(params).toString();
    const call = async (access) => fetchFn(`${HOST}${path}${qs ? `?${qs}` : ''}`, {
      headers:{ ...HEADERS, authorization:`Bearer ${access}` }, redirect:'manual', signal:AbortSignal.timeout(8000),
    });
    let res = await call(await getAccess());
    if (res.status === 401) res = await call(await getAccess({ force:true }));
    if (res.status === 401) throw stockbitError('STOCKBIT_ACCESS_REJECTED', 401);
    if (res.status === 429) throw stockbitError('STOCKBIT_RATE_LIMITED', 429);
    if (!res.ok) throw stockbitError(`STOCKBIT_HTTP_${res.status}`, res.status);
    return res.json();
  }

  return { getAccess, getRealtimeQuotes, getJson };
}

let defaultClient = null;
function getRealtimeQuotes(symbols, options) {
  if (!defaultClient) defaultClient = createClient();
  return defaultClient.getRealtimeQuotes(symbols, options);
}

function getJson(path, params) {
  if (!defaultClient) defaultClient = createClient();
  return defaultClient.getJson(path, params);
}

module.exports = { createClient, configurationStatus, getRealtimeQuotes, getJson, parseRefresh, KEY };
