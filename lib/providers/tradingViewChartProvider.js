'use strict';

// TradingView chart-feed (public websocket, unauthenticated => IDX_DLY delayed feed).
// Serves real OHLCV with exchange timestamps for 5m and daily bars, which the scanner
// uses as an independent fallback when Yahoo history is unavailable. Many symbols share
// one socket: each symbol gets its own chart session. Every failure resolves to "no rows"
// for that symbol; the caller decides what to do with gaps.

const ENDPOINT = 'wss://data.tradingview.com/socket.io/websocket?type=chart';
const ORIGIN = 'https://www.tradingview.com';
const SYMBOL_RE = /^\^?[A-Z0-9]{1,12}$/;

function tvSymbol(symbol) {
  const clean = String(symbol || '').trim().toUpperCase().replace(/\.JK$/, '');
  if (clean === '^JKSE' || clean === 'JKSE' || clean === 'COMPOSITE') return 'IDX:COMPOSITE';
  return SYMBOL_RE.test(clean) ? `IDX:${clean.replace(/^\^/, '')}` : null;
}

function encode(m, p) {
  const body = JSON.stringify({ m, p });
  return `~m~${body.length}~m~${body}`;
}

/** Split a raw frame into payload strings using the declared lengths. */
function decode(raw) {
  const text = String(raw);
  const out = [];
  let i = 0;
  while (i < text.length) {
    const head = /^~m~(\d+)~m~/.exec(text.slice(i));
    if (!head) break;
    const start = i + head[0].length;
    const length = Number(head[1]);
    out.push(text.slice(start, start + length));
    i = start + length;
  }
  return out;
}

const finite = (value) => (value == null || !Number.isFinite(Number(value)) ? null : Number(value));

function toRows(series) {
  return (Array.isArray(series) ? series : []).map((point) => {
    const v = point?.v || [];
    const row = {
      timestamp:Number.isFinite(Number(v[0])) ? new Date(Number(v[0]) * 1000).toISOString() : null,
      open:finite(v[1]), high:finite(v[2]), low:finite(v[3]), close:finite(v[4]), volume:finite(v[5]) ?? 0,
    };
    return row.timestamp && row.close > 0 && row.open > 0 && row.high > 0 && row.low > 0 ? row : null;
  }).filter(Boolean).sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

function defaultSocket(url, origin) {
  const Impl = globalThis.WebSocket || require('ws');
  return new Impl(url, { headers:{ Origin:origin } });
}

/**
 * @param {string[]} symbols scanner symbols (e.g. BBCA, BBCA.JK, ^JKSE)
 * @param {{timeframe?:string,count?:number,timeoutMs?:number,socketFactory?:Function}} options
 * @returns {Promise<{rows:Map<string,object[]>, errors:string[]}>}
 */
function batchOnce(symbols, options = {}) {
  if (process.env.TV_CHART_DISABLED === '1' && !options.socketFactory) {
    return Promise.resolve({ rows:new Map(), errors:(symbols || []).map((s) => `${s}:TV_CHART_DISABLED`) });
  }
  const timeframe = options.timeframe || '5';
  const count = Math.max(10, Math.min(Number(options.count) || 300, 5000));
  const timeoutMs = Math.max(1000, Math.min(Number(options.timeoutMs) || 10000, 30000));
  const socketFactory = options.socketFactory || defaultSocket;
  const rows = new Map();
  const errors = [];
  const sessions = new Map();
  for (const symbol of Array.from(new Set(symbols || []))) {
    const tv = tvSymbol(symbol);
    if (!tv) { errors.push(`${symbol}:INVALID_SYMBOL`); continue; }
    sessions.set(`cs_${sessions.size}_${Math.random().toString(36).slice(2, 10)}`, { symbol, tv });
  }
  if (!sessions.size) return Promise.resolve({ rows, errors });

  return new Promise((resolve) => {
    let socket;
    let finished = false;
    const pending = new Set(sessions.keys());
    const finish = (reason) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (reason) for (const id of pending) errors.push(`${sessions.get(id).symbol}:${reason}`);
      try { socket?.close(); } catch (_) { /* ignore */ }
      resolve({ rows, errors });
    };
    const settle = (id, value, error) => {
      if (!pending.has(id)) return;
      pending.delete(id);
      const { symbol } = sessions.get(id);
      if (value?.length) rows.set(symbol, value);
      else errors.push(`${symbol}:${error || 'EMPTY'}`);
      try { socket.send(encode('chart_delete_session', [id])); } catch (_) { /* ignore */ }
      if (!pending.size) finish();
    };
    const timer = setTimeout(() => finish('TV_CHART_TIMEOUT'), timeoutMs);
    try {
      socket = socketFactory(ENDPOINT, ORIGIN);
    } catch (error) {
      finish('TV_CHART_SOCKET_FAILED');
      return;
    }
    socket.onopen = () => {
      try {
        socket.send(encode('set_auth_token', ['unauthorized_user_token']));
        for (const [id, { tv }] of sessions) {
          socket.send(encode('chart_create_session', [id, '']));
          socket.send(encode('resolve_symbol', [id, 's1', `=${JSON.stringify({ symbol:tv, adjustment:'splits', session:'regular' })}`]));
          socket.send(encode('create_series', [id, 'sds_1', 's1', 's1', timeframe, count, '']));
        }
      } catch (_) { finish('TV_CHART_SEND_FAILED'); }
    };
    socket.onmessage = (event) => {
      const raw = String(event?.data ?? event);
      for (const payload of decode(raw)) {
        if (payload.startsWith('~h~')) { try { socket.send(`~m~${payload.length}~m~${payload}`); } catch (_) { /* ignore */ } continue; }
        let message;
        try { message = JSON.parse(payload); } catch (_) { continue; }
        const id = Array.isArray(message?.p) ? message.p[0] : null;
        if (!sessions.has(id)) continue;
        if (message.m === 'symbol_error' || message.m === 'series_error') settle(id, null, message.m.toUpperCase());
        else if (message.m === 'timescale_update') settle(id, toRows(message.p[1]?.sds_1?.s), 'EMPTY');
      }
    };
    socket.onerror = () => finish('TV_CHART_SOCKET_ERROR');
    socket.onclose = () => finish('TV_CHART_SOCKET_CLOSED');
  });
}

const RETRYABLE = /:(TV_CHART_TIMEOUT|TV_CHART_SOCKET_ERROR|TV_CHART_SOCKET_CLOSED|TV_CHART_SOCKET_FAILED|TV_CHART_SEND_FAILED)$/;

/** One attempt on a fresh socket, then one retry for symbols lost to a stalled/dropped socket. */
async function getBatchHistory(symbols, options = {}) {
  const total = Math.max(1000, Math.min(Number(options.timeoutMs) || 10000, 30000));
  const started = Date.now();
  const first = await batchOnce(symbols, { ...options, timeoutMs:Math.max(1000, Math.round(total * 0.55)) });
  const retry = first.errors.filter((e) => RETRYABLE.test(e)).map((e) => e.replace(RETRYABLE, ''));
  const remaining = total - (Date.now() - started);
  if (!retry.length || remaining < 1000) return first;
  const second = await batchOnce(retry, { ...options, timeoutMs:remaining });
  for (const [symbol, rows] of second.rows) first.rows.set(symbol, rows);
  const retried = new Set(retry);
  return { rows:first.rows, errors:[...first.errors.filter((e) => !retried.has(e.replace(/:[^:]+$/, ''))), ...second.errors] };
}

module.exports = { getBatchHistory, tvSymbol, encode, decode, toRows };
