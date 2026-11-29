'use strict';

const { setWriteCors } = require('../lib/utils/http');
const { authorizeWrite, rateLimit, clientId, readJsonBody } = require('../lib/utils/security');

const MAX_ROWS = 5000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const SYMBOL_RE = /^[A-Z0-9]{2,8}$/;
function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function normalizeDate(v) {
  const s = String(v || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : null;
}
function toDbRow(row) {
  if (!row || typeof row !== 'object') throw new Error('row must be an object');
  const symbol = String(row.symbol || '').trim().toUpperCase().replace(/\.JK$/, '');
  if (!SYMBOL_RE.test(symbol)) throw new Error('invalid symbol');
  const tradeDate = normalizeDate(row.tradeDate || row.trade_date);
  if (!symbol) throw new Error('symbol required');
  if (!tradeDate) throw new Error('tradeDate required');
  return {
    symbol,
    trade_date: tradeDate,
    broker_buy: num(row.brokerBuy),
    broker_sell: num(row.brokerSell),
    foreign_buy: num(row.foreignBuy),
    foreign_sell: num(row.foreignSell),
    net_buy: num(row.netBuy),
    freq_buy: num(row.freqBuy),
    freq_sell: num(row.freqSell),
    volume_avg5d: num(row.volumeAvg5d),
    source: String(row.source || 'api-upload').replace(/[^\w .:-]/g, '').slice(0, 40) || 'api-upload',
    updated_at: new Date().toISOString(),
  };
}
module.exports = async function handler(req, res) {
  setWriteCors(req, res, 'POST, OPTIONS');
  res.setHeader('Content-Type', 'application/json');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ status:'error', error:'METHOD_NOT_ALLOWED' });
  if (!authorizeWrite(req, res, (code, body) => res.status(code).json(body))) return;
  const limit = rateLimit(`flow:${clientId(req)}`, 20, 60 * 1000);
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSec));
    return res.status(429).json({ status:'error', error:'RATE_LIMITED' });
  }

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    return res.status(503).json({ status:'error', error:'SUPABASE_NOT_CONFIGURED' });
  }

  let body;
  try {
    body = await readJsonBody(req, MAX_BODY_BYTES);
  } catch (error) {
    if (error.code === 'PAYLOAD_TOO_LARGE') return res.status(413).json({ status:'error', error:'PAYLOAD_TOO_LARGE' });
    return res.status(400).json({ status:'error', error:'INVALID_JSON' });
  }

  const rows = Array.isArray(body) ? body : body.rows;
  if (!Array.isArray(rows)) return res.status(400).json({ status:'error', error:'ROWS_ARRAY_REQUIRED' });
  if (rows.length > MAX_ROWS) return res.status(413).json({ status:'error', error:'TOO_MANY_ROWS', max:MAX_ROWS });

  const accepted = [];
  const rejected = [];
  rows.forEach((row, index) => {
    try {
      accepted.push(toDbRow(row));
    } catch (error) {
      rejected.push({ index, error:error.message });
    }
  });

  if (!accepted.length) {
    return res.status(400).json({ status:'error', error:'NO_VALID_ROWS', accepted:0, rejected });
  }

  const endpoint = `${url.replace(/\/$/,'')}/rest/v1/idx_flow_data?on_conflict=symbol,trade_date`;
  let upsert;
  try {
  upsert = await fetch(endpoint, {
    method:'POST',
    headers:{
      apikey:key,
      Authorization:`Bearer ${key}`,
      'Content-Type':'application/json',
      Prefer:'resolution=merge-duplicates',
    },
    body:JSON.stringify(accepted),
    signal:AbortSignal.timeout(15000),
  });
  } catch (error) {
    return res.status(502).json({ status:'error', error:'SUPABASE_UNREACHABLE' });
  }

  if (!upsert.ok) {
    // Upstream body is not echoed: it can leak schema/config details.
    return res.status(502).json({ status:'error', error:'SUPABASE_UPSERT_FAILED', upstreamStatus:upsert.status, accepted:accepted.length, rejected });
  }

  return res.status(200).json({ status:'ok', accepted:accepted.length, rejected:rejected.length, rejectedRows:rejected });
};

