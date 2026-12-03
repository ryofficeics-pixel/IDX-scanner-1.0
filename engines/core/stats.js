'use strict';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function mean(xs) { const v = xs.filter(isNum); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; }

/** Sample standard deviation (n-1). */
function stdev(xs) {
  const v = xs.filter(isNum);
  if (v.length < 2) return null;
  const m = mean(v);
  return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1));
}

function median(xs) {
  const v = xs.filter(isNum).sort((a, b) => a - b);
  if (!v.length) return null;
  const h = Math.floor(v.length / 2);
  return v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2;
}

/** Share of values strictly below x (0..1). */
function percentileRank(xs, x) {
  const v = xs.filter(isNum);
  if (!v.length || !isNum(x)) return null;
  return v.filter((y) => y < x).length / v.length;
}

function pearson(a, b) {
  const pairs = [];
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (isNum(a[i]) && isNum(b[i])) pairs.push([a[i], b[i]]);
  const n = pairs.length;
  if (n < 3) return { r: null, n };
  const ma = pairs.reduce((s, p) => s + p[0], 0) / n;
  const mb = pairs.reduce((s, p) => s + p[1], 0) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (const [x, y] of pairs) { sab += (x - ma) * (y - mb); saa += (x - ma) ** 2; sbb += (y - mb) ** 2; }
  return { r: saa && sbb ? sab / Math.sqrt(saa * sbb) : null, n };
}

/** Simple returns from a price series aligned to the input (first element null). */
function returns(prices) {
  return prices.map((p, i) => (i && isNum(p) && isNum(prices[i - 1]) && prices[i - 1] > 0 ? p / prices[i - 1] - 1 : null));
}

/**
 * Pairwise Pearson correlation of daily returns, aligned by date. [E-030]
 * series: { [ticker]: [{date, close}] } (adjusted closes).
 */
function correlationMatrix(series) {
  const tickers = Object.keys(series);
  const dates = [...new Set(tickers.flatMap((t) => series[t].map((b) => b.date)))].sort();
  const ret = {};
  for (const t of tickers) {
    const m = new Map(series[t].map((b) => [b.date, b.close]));
    ret[t] = returns(dates.map((d) => (m.has(d) ? m.get(d) : null)));
  }
  const r = tickers.map((a) => tickers.map((b) => (a === b ? 1 : pearson(ret[a], ret[b]).r)));
  const n = tickers.map((a) => tickers.map((b) => pearson(ret[a], ret[b]).n));
  return { tickers, r, n };
}

function winsorize(xs, lo = 0.05, hi = 0.95) {
  const v = xs.filter(isNum).sort((a, b) => a - b);
  if (!v.length) return xs.slice();
  const q = (p) => v[Math.min(v.length - 1, Math.max(0, Math.floor(p * (v.length - 1))))];
  const a = q(lo), b = q(hi);
  return xs.map((x) => (isNum(x) ? Math.min(b, Math.max(a, x)) : x));
}

function zscores(xs) {
  const m = mean(xs), s = stdev(xs);
  return xs.map((x) => (isNum(x) && s ? (x - m) / s : null));
}

/** Two-proportion z-test (p1 from n1 vs p2 from n2). */
function twoProportionZ(k1, n1, k2, n2) {
  if (!n1 || !n2) return null;
  const p1 = k1 / n1, p2 = k2 / n2, p = (k1 + k2) / (n1 + n2);
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  return se ? (p1 - p2) / se : null;
}

/** Deterministic PRNG (mulberry32) for reproducible random baselines. */
function rng(seed = 1) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

module.exports = { isNum, mean, stdev, median, percentileRank, pearson, returns, correlationMatrix, winsorize, zscores, twoProportionZ, rng };
