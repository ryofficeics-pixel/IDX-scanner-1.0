'use strict';

// Order-flow reading from Stockbit's read-only order-trade endpoints (paths per stockbit-mcp 1.3.0, MIT):
//   /order-trade/trade-book?symbol=&group_by=1      -> per-price buy/sell blocks for today's session
//   /order-trade/running-trade?symbols=&order_by=1  -> first <=100 prints of the session, aggressor side
//   /order-trade/running-trade/chart/:symbol        -> 1-minute price + top-broker value grid
// Known limits (measured upstream): the tape holds only the first 100 prints and runs 8-10 min late;
// broker-derived data publishes ~18:00 WIB. HAKA = buyer-initiated (lifted offer), HAKI = seller-initiated.
// Parsing is defensive: unknown shapes yield nulls, never guesses.

function readRaw(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') { const n = Number(v.replace(/,/g, '')); return Number.isFinite(n) ? n : null; }
  if (typeof v === 'object' && 'raw' in v) return readRaw(v.raw);
  return null;
}

const dataOf = (payload) => (payload && typeof payload === 'object' && payload.data && typeof payload.data === 'object' ? payload.data : payload || {});

function block(b) {
  if (!b || typeof b !== 'object') return { lot:null, value:null, freq:null };
  return { lot:readRaw(b.lot ?? b.volume), value:readRaw(b.value), freq:readRaw(b.frequency ?? b.freq) };
}

/** Trade book -> HAKA/HAKI per price, VWAPs, POC. */
function parseTradeBook(payload) {
  const d = dataOf(payload);
  const rows = Array.isArray(d.book) ? d.book : Array.isArray(d.trade_book) ? d.trade_book : Array.isArray(d) ? d : [];
  const levels = rows.map((r) => {
    const price = readRaw(r.price);
    const buy = block(r.buy), sell = block(r.sell), total = block(r.total);
    const val = (b) => b.value ?? (b.lot != null && price ? b.lot * 100 * price : null);
    return { price, hakaLot:buy.lot, hakiLot:sell.lot, hakaValue:val(buy), hakiValue:val(sell), totalLot:total.lot ?? ((buy.lot || 0) + (sell.lot || 0)) };
  }).filter((l) => l.price > 0).sort((a, b) => b.price - a.price);
  if (!levels.length) return null;
  const sum = (k) => levels.reduce((a, l) => a + (l[k] || 0), 0);
  const vwap = (lotKey) => { const lots = sum(lotKey); return lots > 0 ? levels.reduce((a, l) => a + l.price * (l[lotKey] || 0), 0) / lots : null; };
  const poc = levels.reduce((best, l) => ((l.totalLot || 0) > (best.totalLot || 0) ? l : best), levels[0]);
  const hakaValue = sum('hakaValue'), hakiValue = sum('hakiValue');
  return {
    levels, hakaValue, hakiValue, netValue:hakaValue - hakiValue,
    hakaPct:hakaValue + hakiValue > 0 ? (hakaValue / (hakaValue + hakiValue)) * 100 : null,
    vwapHaka:vwap('hakaLot'), vwapHaki:vwap('hakiLot'), poc:poc.price,
  };
}

/** First <=100 prints with aggressor side; cumulative delta over them. */
function parseOpeningTape(payload, symbol) {
  const d = dataOf(payload);
  const rows = Array.isArray(d.running_trade) ? d.running_trade : [];
  let cvd = 0;
  const prints = [];
  for (const r of rows) {
    const code = String(r.code || '').toUpperCase();
    if (symbol && code && code !== symbol) continue;
    const action = String(r.action || '').toLowerCase();
    const price = readRaw(r.price), lot = readRaw(r.lot);
    if (!(price > 0) || !(lot > 0) || (action !== 'buy' && action !== 'sell')) continue;
    const value = readRaw(r.value) ?? price * lot * 100;
    cvd += action === 'buy' ? value : -value;
    prints.push({ time:String(r.time || ''), side:action === 'buy' ? 'HAKA' : 'HAKI', price, lot, value, cvd });
  }
  prints.sort((a, b) => a.time.localeCompare(b.time));
  let run = 0;
  for (const p of prints) { run += p.side === 'HAKA' ? p.value : -p.value; p.cvd = run; }
  const big = prints.filter((p) => p.value >= 1e8);
  return { prints, count:prints.length, cvd:run, bigHaka:big.filter((p) => p.side === 'HAKA').reduce((a, p) => a + p.value, 0),
    bigHaki:big.filter((p) => p.side === 'HAKI').reduce((a, p) => a + p.value, 0), date:typeof d.date === 'string' ? d.date : null };
}

/** 1-minute grid: price path and top-broker value. */
function parseMinuteChart(payload) {
  const d = dataOf(payload);
  const price = (Array.isArray(d.price_chart_data) ? d.price_chart_data : []).map((p) => ({
    time:String(p.time || p.datetime_label || ''), price:readRaw(p.value), high:readRaw(p.high), low:readRaw(p.low),
  })).filter((p) => p.price > 0);
  const series = Array.isArray(d.broker_chart_data) ? d.broker_chart_data : [];
  const valueSeries = series.find((s) => String(s.type || s.chart_type || '').includes('VALUE')) || series[0];
  const brokers = (Array.isArray(valueSeries?.charts) ? valueSeries.charts : []).map((c) => {
    const pts = Array.isArray(c.chart) ? c.chart : [];
    const last = pts.length ? readRaw(pts[pts.length - 1].value ?? pts[pts.length - 1]) : null;
    return { broker:String(c.broker_code || '').toUpperCase(), lastValue:last, points:pts.length };
  }).filter((b) => b.broker);
  return { price, brokers, from:d.from || null, to:d.to || null, session:d.date_session_info || null };
}

function summarize(book, tape) {
  const notes = [];
  if (book) {
    if (book.hakaPct != null) notes.push(`HAKA ${book.hakaPct.toFixed(0)}% dari nilai transaksi hari ini`);
    if (book.vwapHaka && book.vwapHaki) notes.push(book.vwapHaka > book.vwapHaki ? 'Pembeli agresif rela bayar lebih tinggi (VWAP HAKA > VWAP HAKI)' : 'VWAP HAKA <= VWAP HAKI');
  }
  if (tape?.count) notes.push(`Pembukaan (${tape.count} transaksi pertama): delta ${tape.cvd >= 0 ? '+' : ''}${(tape.cvd / 1e9).toFixed(2)} M`);
  return notes;
}

module.exports = { readRaw, parseTradeBook, parseOpeningTape, parseMinuteChart, summarize };
