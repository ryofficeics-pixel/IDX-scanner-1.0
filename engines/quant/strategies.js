'use strict';

// Strategy primitives (INDEPENDENT). Every function receives bars ending at the decision
// date t (inclusive, already-closed session) and must not look beyond them.

const ind = require('../technical/indicators');
const { zscores, winsorize, twoProportionZ, median } = require('../core/stats');

const last = (xs) => xs[xs.length - 1];
const ok = (x) => typeof x === 'number' && Number.isFinite(x);

/** Total return over `lookback` sessions, optionally skipping the most recent `skip` sessions. */
function momentum(bars, lookback = 60, skip = 0) {
  const end = bars.length - 1 - skip, start = end - lookback;
  if (start < 0) return null;
  return bars[end].close / bars[start].close - 1;
}

/** Relative strength vs benchmark over lookback: (1+r_stock)/(1+r_bench) - 1. */
function relativeStrength(bars, benchBars, lookback = 60) {
  const a = momentum(bars, lookback), b = momentum(benchBars, lookback);
  return ok(a) && ok(b) ? (1 + a) / (1 + b) - 1 : null;
}

/** Trend state: close > MA50 > MA200 (up), close < MA50 < MA200 (down). */
function trend(bars, fast = 50, slow = 200) {
  const c = bars.map((b) => b.close);
  const f = last(ind.sma(c, fast)), s = last(ind.sma(c, slow)), x = last(c);
  if (!ok(f) || !ok(s)) return null;
  return { state: x > f && f > s ? 'up' : x < f && f < s ? 'down' : 'mixed', maFast: f, maSlow: s };
}

/** Mean reversion: z-score of close vs SMA(n) and short RSI. Entry when z <= -zEntry and RSI2 < 10 in an uptrend. */
function meanReversion(bars, n = 20, zEntry = 2) {
  const c = bars.map((b) => b.close);
  const w = c.slice(-n);
  if (w.length < n) return null;
  const m = w.reduce((s, x) => s + x, 0) / n;
  const sd = Math.sqrt(w.reduce((s, x) => s + (x - m) ** 2, 0) / (n - 1));
  const z = sd ? (last(c) - m) / sd : 0;
  const r2 = last(ind.rsi(c, 2));
  return { z, rsi2: r2, signal: z <= -zEntry && r2 < 10 };
}

/** Breakout above highest close of n sessions with volume confirmation. [E-052] */
function breakoutSignal(bars, n = 60, minVolRatio = 1.5) {
  const b = ind.breakout(bars, n), v = ind.volumeRatio(bars, 20);
  if (!b) return null;
  return { ...b, volumeRatio: v, signal: b.isBreakout && ok(v) && v >= minVolRatio };
}

/** Volatility contraction: current ATR% percentile within its own last `window` values (low = contracted). */
function volatilityContraction(bars, n = 14, window = 120) {
  const a = ind.atr(bars, n);
  const pctAtr = a.map((x, i) => (ok(x) ? x / bars[i].close : null)).filter(ok).slice(-window);
  if (pctAtr.length < 20) return null;
  const cur = last(pctAtr);
  return { atrPct: cur, percentile: pctAtr.filter((x) => x < cur).length / pctAtr.length };
}

/** Volume expansion: today's volume vs 20-day average. */
function volumeExpansion(bars, n = 20, min = 2) {
  const v = ind.volumeRatio(bars, n);
  return ok(v) ? { ratio: v, signal: v >= min } : null;
}

/**
 * Cross-sectional multi-factor rank. factors: { name: { values:{sym:number}, weight, higherIsBetter } }.
 * Each factor is winsorised (5/95) then z-scored; missing factor weight is dropped for that symbol
 * (renormalised), never imputed. Returns sorted [{symbol, score, coverage}].
 */
function multiFactorRank(symbols, factors) {
  const z = {};
  for (const [name, f] of Object.entries(factors)) {
    const raw = symbols.map((s) => (ok(f.values[s]) ? f.values[s] * (f.higherIsBetter === false ? -1 : 1) : null));
    const zs = zscores(winsorize(raw));
    z[name] = Object.fromEntries(symbols.map((s, i) => [s, zs[i]]));
  }
  const totalW = Object.values(factors).reduce((s, f) => s + f.weight, 0);
  return symbols.map((s) => {
    let w = 0, v = 0;
    for (const [name, f] of Object.entries(factors)) if (ok(z[name][s])) { w += f.weight; v += f.weight * z[name][s]; }
    return { symbol: s, score: w ? v / w : null, coverage: totalW ? w / totalW : 0 };
  }).sort((a, b) => (b.score ?? -Infinity) - (a.score ?? -Infinity));
}

/** Risk-adjusted opportunity: reward distance to target over risk distance to stop, penalised by ATR%. */
function opportunity({ entry, target, stop, atrPct }) {
  if (!(entry > stop) || !(target > entry)) return null;
  const rr = (target - entry) / (entry - stop);
  return { rewardRisk: rr, score: ok(atrPct) && atrPct > 0 ? rr / (1 + 10 * atrPct) : rr };
}

/** ATR-based position size: risk `riskPct` of equity between entry and stop, in whole lots. */
function positionSize({ equity, entry, stop, riskPct = 0.01, lot = 100 }) {
  if (!(entry > stop)) return 0;
  const shares = (equity * riskPct) / (entry - stop);
  return Math.floor(shares / lot) * lot;
}

/**
 * Event study for a signal (the method behind Vestora's /sinyal track record [E-053]):
 * entry at next session open, exit at close of session t+h. Compares the hit rate with the
 * unconditional base rate over the same symbols/dates.
 * events: [{symbol, i}] where i is the signal bar index in bars[symbol].
 * direction: +1 for bullish, -1 for bearish.
 */
function eventStudy(barsBySymbol, events, { horizon = 10, direction = 1 } = {}) {
  const fwd = (bars, i) => (i + horizon < bars.length && bars[i + 1].open > 0 ? bars[i + horizon].close / bars[i + 1].open - 1 : null);
  const sig = events.map((e) => fwd(barsBySymbol[e.symbol], e.i)).filter(ok);
  const base = [];
  for (const bars of Object.values(barsBySymbol)) for (let i = 0; i < bars.length; i++) { const r = fwd(bars, i); if (ok(r)) base.push(r); }
  const hit = (r) => (direction > 0 ? r > 0 : r < 0);
  const k1 = sig.filter(hit).length, k2 = base.filter(hit).length;
  return {
    n: sig.length, hitRate: sig.length ? k1 / sig.length : null, medianReturn: median(sig),
    baseN: base.length, baseHitRate: base.length ? k2 / base.length : null,
    edge: sig.length && base.length ? k1 / sig.length - k2 / base.length : null,
    z: twoProportionZ(k1, sig.length, k2, base.length),
  };
}

module.exports = { momentum, relativeStrength, trend, meanReversion, breakoutSignal, volatilityContraction, volumeExpansion, multiFactorRank, opportunity, positionSize, eventStudy };
