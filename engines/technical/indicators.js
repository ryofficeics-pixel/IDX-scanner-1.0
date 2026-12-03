'use strict';

// Dependency-free indicator set. Arrays are aligned with input; warm-up slots are null.
// Bars: { date, open, high, low, close, volume, value? } in chronological order.

const ok = (x) => typeof x === 'number' && Number.isFinite(x);

function sma(xs, n) {
  const out = new Array(xs.length).fill(null);
  let s = 0, c = 0;
  for (let i = 0; i < xs.length; i++) {
    s += xs[i]; c++;
    if (c > n) { s -= xs[i - n]; c--; }
    if (c === n) out[i] = s / n;
  }
  return out;
}

function ema(xs, n) {
  const out = new Array(xs.length).fill(null);
  const k = 2 / (n + 1);
  let prev = null;
  for (let i = 0; i < xs.length; i++) {
    if (i === n - 1) { prev = xs.slice(0, n).reduce((a, b) => a + b, 0) / n; out[i] = prev; }
    else if (i >= n) { prev = xs[i] * k + prev * (1 - k); out[i] = prev; }
  }
  return out;
}

/** Wilder RSI. */
function rsi(closes, n = 14) {
  const out = new Array(closes.length).fill(null);
  if (closes.length <= n) return out;
  let g = 0, l = 0;
  for (let i = 1; i <= n; i++) { const d = closes[i] - closes[i - 1]; if (d > 0) g += d; else l -= d; }
  g /= n; l /= n;
  out[n] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  for (let i = n + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    g = (g * (n - 1) + Math.max(d, 0)) / n;
    l = (l * (n - 1) + Math.max(-d, 0)) / n;
    out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
}

/** Stochastic %K(n, slowing) and %D(d). Vestora presets: 5·3·3, 14·1·3, 21·5·5. [E-050] */
function stochastic(bars, n = 14, slowing = 1, d = 3) {
  const raw = bars.map((_, i) => {
    if (i < n - 1) return null;
    let hh = -Infinity, ll = Infinity;
    for (let j = i - n + 1; j <= i; j++) { hh = Math.max(hh, bars[j].high); ll = Math.min(ll, bars[j].low); }
    return hh === ll ? 50 : ((bars[i].close - ll) / (hh - ll)) * 100;
  });
  const smooth = (xs, m) => xs.map((_, i) => {
    if (m === 1) return xs[i];
    const w = xs.slice(Math.max(0, i - m + 1), i + 1);
    return w.length === m && w.every(ok) ? w.reduce((a, b) => a + b, 0) / m : null;
  });
  const k = smooth(raw, slowing);
  return { k, d: smooth(k, d) };
}

function macd(closes, fast = 12, slow = 26, signal = 9) {
  const ef = ema(closes, fast), es = ema(closes, slow);
  const line = closes.map((_, i) => (ok(ef[i]) && ok(es[i]) ? ef[i] - es[i] : null));
  const start = line.findIndex(ok);
  const sig = new Array(closes.length).fill(null);
  if (start >= 0) {
    const e = ema(line.slice(start), signal);
    e.forEach((v, i) => { sig[start + i] = v; });
  }
  return { macd: line, signal: sig, histogram: line.map((v, i) => (ok(v) && ok(sig[i]) ? v - sig[i] : null)) };
}

/** Wilder ATR. */
function atr(bars, n = 14) {
  const tr = bars.map((b, i) => (i === 0 ? b.high - b.low : Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close))));
  const out = new Array(bars.length).fill(null);
  if (bars.length < n + 1) return out;
  let a = tr.slice(1, n + 1).reduce((s, x) => s + x, 0) / n;
  out[n] = a;
  for (let i = n + 1; i < bars.length; i++) { a = (a * (n - 1) + tr[i]) / n; out[i] = a; }
  return out;
}

function bollinger(closes, n = 20, k = 2) {
  const m = sma(closes, n);
  return closes.map((_, i) => {
    if (!ok(m[i])) return null;
    const w = closes.slice(i - n + 1, i + 1);
    const sd = Math.sqrt(w.reduce((a, x) => a + (x - m[i]) ** 2, 0) / n);
    return { mid: m[i], upper: m[i] + k * sd, lower: m[i] - k * sd, width: (2 * k * sd) / m[i] };
  });
}

/** Swing pivots: bar i is a pivot high if its high is the strict max of [i-k, i+k]. */
function pivots(bars, k = 3) {
  const highs = [], lows = [];
  for (let i = k; i < bars.length - k; i++) {
    let isH = true, isL = true;
    for (let j = i - k; j <= i + k; j++) {
      if (j === i) continue;
      if (bars[j].high >= bars[i].high) isH = false;
      if (bars[j].low <= bars[i].low) isL = false;
    }
    if (isH) highs.push({ i, date: bars[i].date, price: bars[i].high });
    if (isL) lows.push({ i, date: bars[i].date, price: bars[i].low });
  }
  return { highs, lows };
}

/**
 * Support/resistance levels: cluster pivot prices within `tol` x ATR; keep clusters with >= minTouches.
 * Vestora: levels from turning points over the last 260 sessions, labelled with touch count. [E-005] (exact
 * clustering rule UNKNOWN, U-04; this is INDEPENDENT.)
 */
function levels(bars, { lookback = 260, k = 3, tol = 0.5, minTouches = 2 } = {}) {
  const w = bars.slice(-lookback);
  const a = atr(w, 14).filter(ok).pop() || 0;
  const { highs, lows } = pivots(w, k);
  const pts = [...highs, ...lows].sort((x, y) => x.price - y.price);
  const clusters = [];
  for (const p of pts) {
    const c = clusters[clusters.length - 1];
    if (c && p.price - c.prices[c.prices.length - 1] <= tol * a) c.prices.push(p.price), c.dates.push(p.date);
    else clusters.push({ prices: [p.price], dates: [p.date] });
  }
  const last = w[w.length - 1].close;
  return clusters.filter((c) => c.prices.length >= minTouches).map((c) => {
    const price = c.prices.reduce((s, x) => s + x, 0) / c.prices.length;
    return { price, touches: c.prices.length, lastTouch: c.dates.sort().pop(), side: price < last ? 'support' : 'resistance', distancePct: price / last - 1 };
  });
}

/**
 * Demand/supply zones: the base candle before an impulsive move of >= minAtr x ATR within `span` bars.
 * Zone = base candle body..wick range. Vestora labels zones "2.2x ATR" etc. [E-006]; rule details INDEPENDENT.
 */
function zones(bars, { minAtr = 2, span = 3, lookback = 260 } = {}) {
  const off = Math.max(0, bars.length - lookback);
  const w = bars.slice(off);
  const a = atr(w, 14);
  const out = [];
  for (let i = 15; i < w.length - span; i++) {
    if (!ok(a[i])) continue;
    const base = w[i];
    const after = w.slice(i + 1, i + 1 + span);
    const up = Math.max(...after.map((b) => b.high)) - base.high;
    const dn = base.low - Math.min(...after.map((b) => b.low));
    if (up >= minAtr * a[i]) out.push({ type: 'demand', low: base.low, high: Math.max(base.open, base.close), date: base.date, strength: up / a[i] });
    else if (dn >= minAtr * a[i]) out.push({ type: 'supply', low: Math.min(base.open, base.close), high: base.high, date: base.date, strength: dn / a[i] });
  }
  return out;
}

/** Fibonacci retracement levels from a swing low to swing high (price retraces down from high). [E-007 VERIFIED] */
function fibonacci(low, high, ratios = [0.236, 0.382, 0.5, 0.618, 0.786]) {
  return Object.fromEntries(ratios.map((r) => [r, high - r * (high - low)]));
}

/** Position of close inside the 52-week (250-session) low-high range. [E-002 VERIFIED] */
function rangePosition(bars, n = 250) {
  const w = bars.slice(-n);
  const lo = Math.min(...w.map((b) => b.low)), hi = Math.max(...w.map((b) => b.high));
  const c = w[w.length - 1].close;
  return { low: lo, high: hi, position: hi > lo ? (c - lo) / (hi - lo) : null };
}

/**
 * Regular divergence over the last two pivots: bullish = price lower low & oscillator higher low;
 * bearish = price higher high & oscillator lower high. [E-051]
 */
function divergence(bars, osc, { k = 3, maxGap = 60 } = {}) {
  const { highs, lows } = pivots(bars, k);
  const res = { bullish: null, bearish: null };
  const pair = (ps) => (ps.length >= 2 ? ps.slice(-2) : null);
  const l = pair(lows), h = pair(highs);
  if (l && l[1].i - l[0].i <= maxGap && ok(osc[l[0].i]) && ok(osc[l[1].i]) && l[1].price < l[0].price && osc[l[1].i] > osc[l[0].i]) res.bullish = { from: l[0], to: l[1] };
  if (h && h[1].i - h[0].i <= maxGap && ok(osc[h[0].i]) && ok(osc[h[1].i]) && h[1].price > h[0].price && osc[h[1].i] < osc[h[0].i]) res.bearish = { from: h[0], to: h[1] };
  return res;
}

/** Close breaks the highest close of the previous n sessions. [E-052] */
function breakout(bars, n = 60) {
  if (bars.length < n + 1) return null;
  const prev = bars.slice(-n - 1, -1).map((b) => b.close);
  const level = Math.max(...prev);
  const last = bars[bars.length - 1];
  return { isBreakout: last.close > level, level, close: last.close };
}

/** Volume of the last bar over the average of the previous n bars. */
function volumeRatio(bars, n = 20) {
  if (bars.length < n + 1) return null;
  const avg = bars.slice(-n - 1, -1).reduce((s, b) => s + b.volume, 0) / n;
  return avg > 0 ? bars[bars.length - 1].volume / avg : null;
}

/** Last crossover state of a fast/slow pair at the final index: 'golden' | 'death' | null. */
function crossAt(fast, slow, i = fast.length - 1) {
  if (i < 1 || ![fast[i], slow[i], fast[i - 1], slow[i - 1]].every(ok)) return null;
  if (fast[i - 1] <= slow[i - 1] && fast[i] > slow[i]) return 'golden';
  if (fast[i - 1] >= slow[i - 1] && fast[i] < slow[i]) return 'death';
  return null;
}

module.exports = { sma, ema, rsi, stochastic, macd, atr, bollinger, pivots, levels, zones, fibonacci, rangePosition, divergence, breakout, volumeRatio, crossAt };
