'use strict';

// Out-of-sample validation of lib/engine/researchConfluence.js on daily IDX data.
// Event: every session t for every symbol (features from bars <= t only).
// Trade: buy next open (skipped when locked at ARA), stop/TP1 from the plan built at t, max 10 sessions,
// stop checked before target, fees 0.15% + 0.25%. Development < SPLIT <= holdout.
// Usage: node scripts/validateConfluence.js [symbols=100] [split=2025-01-01]
// Caveat: universe = today's most liquid names -> survivorship bias (delisted names absent).

const fs = require('node:fs');
const path = require('node:path');
const { researchConfluence } = require('../lib/engine/researchConfluence');
const idx = require('../engines/core/idx');

const N = Number(process.argv[2] || 100);
const SPLIT = process.argv[3] || '2025-01-01';
const CACHE = path.join(__dirname, '..', '.replay-cache', 'confluence-daily.json');
const HORIZON = 10;
const FEES = idx.DEFAULT_FEES.buy + idx.DEFAULT_FEES.sell;

async function fetchDaily(sym) {
  const y = sym === '^JKSE' ? sym : `${sym}.JK`;
  const url = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(y)}?range=5y&interval=1d`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; IDXScanner/3.0)' }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) return null;
  const r = (await res.json())?.chart?.result?.[0];
  if (!r) return null;
  const q = r.indicators.quote[0];
  return r.timestamp.map((t, i) => ({ date: new Date((t + 7 * 3600) * 1000).toISOString().slice(0, 10), open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i], volume: q.volume[i] }))
    .filter((b) => b.open > 0 && b.high > 0 && b.low > 0 && b.close > 0);
}

async function load() {
  if (fs.existsSync(CACHE)) { const c = JSON.parse(fs.readFileSync(CACHE, 'utf8')); if (Object.keys(c).length >= N) return c; }
  const uni = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'idx-symbols.json'), 'utf8')).slice(0, N).map((r) => r.symbol);
  const out = {};
  for (const s of ['^JKSE', ...uni]) {
    try { const d = await fetchDaily(s); if (d && d.length > 300) out[s] = d; } catch (_) { /* skip */ }
    await new Promise((r) => setTimeout(r, 350));
  }
  fs.mkdirSync(path.dirname(CACHE), { recursive: true });
  fs.writeFileSync(CACHE, JSON.stringify(out));
  return out;
}

function simulate(bars, t, plan) {
  const e = bars[t + 1];
  const lim = idx.priceLimits(bars[t].close, { date: e.date });
  if (e.low >= lim.ara) return null; // locked limit-up: no fill
  const entry = e.open;
  if (entry <= plan.stop) return entry * (1 - idx.DEFAULT_FEES.sell) / (entry * (1 + idx.DEFAULT_FEES.buy)) - 1;
  for (let j = t + 1; j <= Math.min(t + HORIZON, bars.length - 1); j++) {
    const b = bars[j];
    let exit = null;
    if (b.low <= plan.stop) exit = j === t + 1 ? plan.stop : Math.min(b.open, plan.stop);
    else if (b.high >= plan.tp1 && plan.tp1 > entry) exit = Math.max(j === t + 1 ? plan.tp1 : b.open, plan.tp1);
    if (exit == null && j === Math.min(t + HORIZON, bars.length - 1)) exit = b.close;
    if (exit != null) return (exit * (1 - idx.DEFAULT_FEES.sell)) / (entry * (1 + idx.DEFAULT_FEES.buy)) - 1;
  }
  return null;
}

function stats(xs) {
  if (!xs.length) return { n: 0 };
  const s = [...xs].sort((a, b) => a - b);
  const wins = xs.filter((x) => x > 0);
  const gw = wins.reduce((a, b) => a + b, 0), gl = -xs.filter((x) => x <= 0).reduce((a, b) => a + b, 0);
  return { n: xs.length, winRate: +(wins.length / xs.length * 100).toFixed(1), avgPct: +(xs.reduce((a, b) => a + b, 0) / xs.length * 100).toFixed(2), medianPct: +(s[Math.floor(s.length / 2)] * 100).toFixed(2), profitFactor: gl ? +(gw / gl).toFixed(2) : null };
}

(async () => {
  const data = await load();
  const ihsg = data['^JKSE'];
  const buckets = {};
  const put = (period, key, r) => { const k = `${period}|${key}`; (buckets[k] = buckets[k] || []).push(r); };
  let symbols = 0;
  for (const [s, bars] of Object.entries(data)) {
    if (s === '^JKSE') continue;
    symbols++;
    for (let t = 260; t < bars.length - HORIZON - 1; t++) {
      const hist = bars.slice(0, t + 1);
      const d = bars[t].date;
      const conf = researchConfluence(hist, ihsg.filter((b) => b.date <= d), { previousClose: bars[t - 1].close, date: d });
      if (!conf.available || !conf.plan) continue;
      if (conf.features.avgValue20 < 1e9) continue; // liquidity floor applies to every bucket incl. base
      const r = simulate(bars, t, conf.plan);
      if (r == null) continue;
      const period = d < SPLIT ? 'dev' : 'holdout';
      put(period, 'ALL (base)', r);
      put(period, `grade ${conf.grade}`, r);
      put(period, conf.vetoes.length ? 'has veto' : 'no veto', r);
      put(period, `score ${Math.min(90, Math.floor(conf.score / 10) * 10)}+`, r);
      if (conf.grade === 'A' && conf.plan.rewardRisk >= 2) put(period, 'grade A & R:R>=2 (upgrade rule)', r);
      if (process.env.DETAIL) {
        for (const v of conf.vetoes) put(period, `veto: ${v.replace(/\(.*\)|[0-9.]+/g, '').trim()}`, r);
        for (const c of conf.confirmations) put(period, `+ ${c}`, r);
      }
    }
  }
  const rows = Object.entries(buckets).map(([k, v]) => { const [period, key] = k.split('|'); return { period, key, ...stats(v) }; })
    .sort((a, b) => (a.period + a.key).localeCompare(b.period + b.key));
  console.log(`symbols=${symbols} split=${SPLIT} horizon=${HORIZON} fees=${(FEES * 100).toFixed(2)}%`);
  console.table(rows);
  fs.writeFileSync(path.join(__dirname, '..', '.replay-cache', 'confluence-validation.json'), JSON.stringify({ symbols, split: SPLIT, rows }, null, 1));
})();
