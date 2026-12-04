'use strict';

const stockbitDirect = require('../lib/providers/stockbitDirect');
const of = require('../lib/engine/orderFlow');
const { rateLimit, clientId } = require('../lib/utils/security');
const cache = require('../lib/cache/memoryCache');

const SYMBOL_RE = /^[A-Z0-9]{2,8}$/;

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).json({ ok:false, error:'METHOD_NOT_ALLOWED' });
  const symbol = String(req.query?.symbol || '').toUpperCase().replace(/\.JK$/, '');
  if (!SYMBOL_RE.test(symbol)) return res.status(400).json({ ok:false, error:'INVALID_SYMBOL' });
  const limit = rateLimit(`orderflow:${clientId(req)}`, 30, 60 * 1000);
  if (!limit.allowed) { res.setHeader('Retry-After', String(limit.retryAfterSec)); return res.status(429).json({ ok:false, error:'RATE_LIMITED' }); }
  const status = stockbitDirect.configurationStatus();
  if (!status.configured) return res.status(503).json({ ok:false, error:'STOCKBIT_NOT_CONFIGURED', status:status.status });

  const key = `orderflow:${symbol}`;
  const hit = cache.get(key, 60 * 1000);
  if (hit && !hit.stale) return res.status(200).json(hit.value);

  const get = (path, params) => stockbitDirect.getJson(path, params).then((v) => ({ ok:true, v }), (e) => {
    const msg = String(e?.message || '');
    const error = e?.code || (/^STOCKBIT_[A-Z0-9_]+$/.test(msg) ? msg : e?.name === 'TimeoutError' ? 'STOCKBIT_TIMEOUT' : `STOCKBIT_SOURCE_FAILED:${msg.replace(/[^\w .:-]/g, '').slice(0, 60)}`);
    console.warn(`orderflow ${path} failed: ${error}`);
    return { ok:false, error };
  });
  const [book, tape, chart] = await Promise.all([
    get('/order-trade/trade-book', { symbol, group_by:'1' }),
    get('/order-trade/running-trade', { symbols:symbol, order_by:'1', limit:'100', action_type:'RUNNING_TRADE_ACTION_TYPE_ALL' }),
    get(`/order-trade/running-trade/chart/${symbol}`),
  ]);
  const tradeBook = book.ok ? of.parseTradeBook(book.v) : null;
  const opening = tape.ok ? of.parseOpeningTape(tape.v, symbol) : null;
  const minute = chart.ok ? of.parseMinuteChart(chart.v) : null;
  const payload = {
    ok:Boolean(tradeBook || opening?.count || minute?.price.length),
    symbol, generatedAt:new Date().toISOString(),
    tradeBook, opening, minute, notes:of.summarize(tradeBook, opening),
    sources:{ tradeBook:book.ok ? (tradeBook ? 'ok' : 'empty_or_unknown_shape') : book.error, opening:tape.ok ? (opening.count ? 'ok' : 'empty') : tape.error,
      minute:chart.ok ? (minute.price.length ? 'ok' : 'empty_or_unknown_shape') : chart.error },
    caveats:['Tape hanya 100 transaksi pertama sesi dan telat 8-10 menit', 'Data broker terbit ±18:00 WIB', 'Belum teruji sebagai sinyal beli'],
  };
  if (req.query?.debug === '1' && book.ok) payload.debugSample = { tradeBookKeys:Object.keys(book.v?.data || book.v || {}), firstLevel:(book.v?.data?.book || [])[0] || null };
  if (payload.ok) cache.set(key, payload);
  return res.status(200).json(payload);
};
