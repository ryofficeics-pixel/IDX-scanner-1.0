'use strict';

// Indo Premier (IPOT) public broker-summary pages: keyless foreign flow and broker
// concentration per symbol. Parsing ported from fzn0x/idx (MIT, see THIRD_PARTY_NOTICES.md)
// and verified against recorded pages in tests/fixtures/ipot. Figures of a million and more
// arrive abbreviated ("1.6 B"); they keep that precision and set `rounded`.

const ENDPOINT = 'https://www.indopremier.com/module/saham/include/data-brokersummary.php';
const FD = { all: 'all', foreign: 'F', domestic: 'D' };
const SYMBOL_RE = /^[A-Z0-9]{2,8}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const mdy = (iso) => { const [y, m, d] = iso.split('-'); return `${m}/${d}/${y}`; };

function url(symbol, date, investor = 'all') {
  if (!SYMBOL_RE.test(symbol)) throw new Error('INVALID_SYMBOL');
  if (!DATE_RE.test(date)) throw new Error('INVALID_DATE');
  if (!FD[investor]) throw new Error('INVALID_INVESTOR');
  return `${ENDPOINT}?code=${symbol}&start=${mdy(date)}&end=${mdy(date)}&fd=${FD[investor]}&board=all`;
}

/** "1.6 M" -> { v:1600000, rounded:true }; "687,067" -> { v:687067, rounded:false }; "" -> null. */
function number(text) {
  const t = String(text == null ? '' : text).trim().replace(/,/g, '');
  if (!t) return null;
  const mult = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 }[t.slice(-1).toUpperCase()];
  const v = Number((mult ? t.slice(0, -1) : t).trim());
  if (!Number.isFinite(v)) return null;
  return { v: Math.round(v * (mult || 1)), rounded: !!mult };
}

const strip = (s) => s.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();

function parse(html) {
  const text = String(html);
  if (/invalid stock code/i.test(text.trim())) return { invalid: true, buyers: [], sellers: [] };
  const a = text.indexOf('<tbody>');
  const b = text.indexOf('</tbody>');
  if (a < 0 || b < 0) throw new Error('IPOT_UNEXPECTED_PAGE');
  let rounded = false;
  const num = (t) => { const n = number(t); if (!n) return null; rounded = rounded || n.rounded; return n.v; };
  const buyers = [];
  const sellers = [];
  text.slice(a, b).split('</tr>').forEach((row, i) => {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => strip(m[1]));
    if (cells.length < 9) return;
    const rank = Number.parseInt(cells[4], 10) || i + 1;
    for (const [side, at] of [[buyers, 0], [sellers, 5]]) {
      const code = cells[at].toUpperCase();
      if (!code) continue;
      side.push({ rank, code, lots: num(cells[at + 1]), value: num(cells[at + 2]), averagePrice: num(cells[at + 3]) });
    }
  });
  const footer = (label) => {
    const i = text.indexOf(label);
    if (i < 0) return null;
    const rest = text.slice(i + label.length);
    return num(rest.slice(0, rest.indexOf('<')));
  };
  return {
    invalid: false, buyers, sellers, rounded,
    totalValue: footer('T. Val :'), totalLots: footer('T.Lot :'), foreignNetValue: footer('F. NVal :'),
  };
}

const traded = (p) => p.buyers.length > 0 || p.sellers.length > 0;

/**
 * One session from its all-investor and foreign pages. Returns null when the stock did not
 * trade or the source has not published the session yet; never guesses.
 */
function foreignDay(date, all, foreign) {
  if (!all || all.invalid || !traded(all)) return null;
  if (!foreign || foreign.invalid || !traded(foreign)) return null;
  const buy = foreign.totalValue;
  const net = foreign.foreignNetValue;
  if (buy == null || net == null || all.totalValue == null) return null;
  const sell = buy - net; // foreign page: footer value is foreign buying
  return {
    tradeDate: date,
    foreignBuy: buy,
    foreignSell: sell,
    netBuy: net,
    value: all.totalValue,
    foreignSharePct: all.totalValue > 0 ? ((buy + sell) / (2 * all.totalValue)) * 100 : null,
    rounded: Boolean(all.rounded || foreign.rounded),
  };
}

async function fetchPage(u, { fetchFn = fetch, attempts = 3, pauseMs = 200, timeoutMs = 6000 } = {}) {
  let res;
  for (let i = 0; i < attempts; i++) {
    if (i) await new Promise((r) => setTimeout(r, pauseMs * 2 ** (i - 1)));
    res = await fetchFn(u, {
      headers: { 'User-Agent': 'Mozilla/5.0 (idx-scanner)', Accept: 'text/html' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status !== 404) break; // the source returns spurious nginx 404s
  }
  if (!res.ok) throw new Error(`IPOT_HTTP_${res.status}`);
  return res.text();
}

/** Foreign flow + broker concentration pages for one symbol and one completed session. */
async function getSessionFlow(symbol, date, opts = {}) {
  const [allHtml, foreignHtml] = await Promise.all([
    fetchPage(url(symbol, date, 'all'), opts),
    fetchPage(url(symbol, date, 'foreign'), opts),
  ]);
  const all = parse(allHtml);
  const foreign = parse(foreignHtml);
  return { flow: foreignDay(date, all, foreign), summary: all, foreign };
}

module.exports = { url, number, parse, foreignDay, fetchPage, getSessionFlow, traded };
