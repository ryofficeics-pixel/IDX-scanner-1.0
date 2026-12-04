'use strict';

const { isJwt } = require('./supabaseKv');

// Writes the daily flow archive (idx_daily_flow, idx_broker_summary) through the
// Supabase REST API with the service-role key. Server/CLI use only.

const SYMBOL_RE = /^[A-Z0-9]{2,8}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CHUNK = 1000;

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

function config(env = process.env) {
  const url = String(env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || '');
  return url && key ? { url, key } : null;
}

function dailyRow(r, tradeDate, source) {
  const symbol = String(r?.symbol || '').toUpperCase();
  if (!SYMBOL_RE.test(symbol) || !DATE_RE.test(tradeDate)) return null;
  const foreignBuy = num(r.foreignBuy), foreignSell = num(r.foreignSell);
  return {
    symbol, trade_date:tradeDate, source,
    close:num(r.close ?? r.lastPrice), previous:num(r.prev ?? r.previousClose), high:num(r.high), low:num(r.low),
    volume:num(r.volume), value:num(r.value), frequency:num(r.freq),
    foreign_buy:foreignBuy, foreign_sell:foreignSell,
    net_foreign:foreignBuy != null && foreignSell != null ? foreignBuy - foreignSell : num(r.netBuy),
    rounded:Boolean(r.rounded),
  };
}

function brokerRows(symbol, tradeDate, summary) {
  if (!summary || summary.invalid || !SYMBOL_RE.test(symbol) || !DATE_RE.test(tradeDate)) return [];
  const out = [];
  for (const [side, list] of [['buy', summary.buyers || []], ['sell', summary.sellers || []]]) {
    for (const b of list) {
      if (!b?.code || !(b.rank > 0)) continue;
      out.push({ symbol, trade_date:tradeDate, side, rank:b.rank, broker:String(b.code).slice(0, 4), lots:num(b.lots), value:num(b.value),
        avg_price:num(b.averagePrice), source:'ipot', rounded:Boolean(summary.rounded) });
    }
  }
  return out;
}

async function upsert(table, rows, { fetchFn = fetch, env = process.env, conflict } = {}) {
  const cfg = config(env);
  if (!cfg) return { ok:false, error:'SUPABASE_NOT_CONFIGURED', written:0 };
  let written = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    let res;
    try {
      res = await fetchFn(`${cfg.url}/rest/v1/${table}?on_conflict=${conflict}`, {
        method:'POST',
        headers:{ apikey:cfg.key, ...(isJwt(cfg.key) ? { Authorization:`Bearer ${cfg.key}` } : {}), 'Content-Type':'application/json', Prefer:'resolution=merge-duplicates,return=minimal' },
        body:JSON.stringify(chunk),
        signal:AbortSignal.timeout(20000),
      });
    } catch {
      return { ok:false, error:'SUPABASE_UNREACHABLE', written };
    }
    if (!res.ok) return { ok:false, error:'SUPABASE_UPSERT_FAILED', upstreamStatus:res.status, written };
    written += chunk.length;
  }
  return { ok:true, written };
}

const upsertDaily = (rows, opts) => upsert('idx_daily_flow', rows, { ...opts, conflict:'symbol,trade_date' });
const upsertBrokers = (rows, opts) => upsert('idx_broker_summary', rows, { ...opts, conflict:'symbol,trade_date,side,rank' });

async function readCursor(id, { fetchFn = fetch, env = process.env } = {}) {
  const cfg = config(env);
  if (!cfg) return null;
  try {
    const res = await fetchFn(`${cfg.url}/rest/v1/flow_backfill_state?id=eq.${encodeURIComponent(id)}&select=cursor_date`, {
      headers:{ apikey:cfg.key, ...(isJwt(cfg.key) ? { Authorization:`Bearer ${cfg.key}` } : {}) }, signal:AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const rows = await res.json();
    return Array.isArray(rows) && rows[0] && DATE_RE.test(rows[0].cursor_date) ? rows[0].cursor_date : null;
  } catch {
    return null;
  }
}

async function writeCursor(id, cursorDate, opts = {}) {
  return upsert('flow_backfill_state', [{ id, cursor_date:cursorDate, updated_at:new Date().toISOString() }], { ...opts, conflict:'id' });
}

module.exports = { config, dailyRow, brokerRows, upsertDaily, upsertBrokers, readCursor, writeCursor };
