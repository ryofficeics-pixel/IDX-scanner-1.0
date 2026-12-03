'use strict';

// Broker-summary analytics (INDEPENDENT; definitions documented in bandarmology-engine/BROKER_ANALYSIS.md).
// A broker code is an exchange member, not a beneficial owner. "Foreign" classifies the member's
// ownership, not the nationality of the money (Vestora states the same caveat [E-060]).
//
// Row contract (one per date x stock x broker):
//   { date, symbol, broker, buyValue, buyVolume, sellValue, sellVolume }  // volume in shares
// Session totals: { date, symbol, value, volume, foreignBuyValue?, foreignSellValue? }

const ok = (x) => typeof x === 'number' && Number.isFinite(x);

/** Aggregate rows over a window into per-broker net positions with average prices. */
function aggregate(rows) {
  const m = new Map();
  for (const r of rows) {
    const a = m.get(r.broker) || { broker: r.broker, buyValue: 0, buyVolume: 0, sellValue: 0, sellVolume: 0, days: new Set() };
    a.buyValue += r.buyValue || 0; a.buyVolume += r.buyVolume || 0;
    a.sellValue += r.sellValue || 0; a.sellVolume += r.sellVolume || 0;
    a.days.add(r.date);
    m.set(r.broker, a);
  }
  return [...m.values()].map((a) => ({
    broker: a.broker,
    buyValue: a.buyValue, sellValue: a.sellValue,
    buyVolume: a.buyVolume, sellVolume: a.sellVolume,
    netValue: a.buyValue - a.sellValue,
    netVolume: a.buyVolume - a.sellVolume,
    avgBuy: a.buyVolume > 0 ? a.buyValue / a.buyVolume : null,
    avgSell: a.sellVolume > 0 ? a.sellValue / a.sellVolume : null,
    activeDays: a.days.size,
  }));
}

/** Top net buyers / sellers. */
function rank(agg, n = 5) {
  const buyers = agg.filter((a) => a.netValue > 0).sort((a, b) => b.netValue - a.netValue).slice(0, n);
  const sellers = agg.filter((a) => a.netValue < 0).sort((a, b) => a.netValue - b.netValue).slice(0, n);
  return { buyers, sellers };
}

/**
 * Top-N net accumulation as share of traded value:
 *   (Σ topN net-buy value − Σ topN |net-sell| value) / total traded value.
 * HYPOTHESIS for Vestora "AKUMULASI BANDAR +52,89% · net 5 broker · dari nilai transaksi" (H-10, U-05);
 * same definition already used by lib/engine/bandar.js (fzn0x/idx thresholds).
 */
function topNetShare(agg, totalValue, n = 5) {
  if (!(totalValue > 0)) return null;
  const { buyers, sellers } = rank(agg, n);
  const b = buyers.reduce((s, a) => s + a.netValue, 0);
  const s = sellers.reduce((t, a) => t + -a.netValue, 0);
  return (b - s) / totalValue;
}

/** Share of total buy value captured by the top-k gross buyers (concentration). */
function buyConcentration(agg, k = 3) {
  const total = agg.reduce((s, a) => s + a.buyValue, 0);
  if (!(total > 0)) return null;
  return agg.map((a) => a.buyValue).sort((x, y) => y - x).slice(0, k).reduce((s, v) => s + v, 0) / total;
}

/** Herfindahl index of net-buy shares among net buyers (0..1). */
function netBuyHHI(agg) {
  const pos = agg.filter((a) => a.netValue > 0);
  const t = pos.reduce((s, a) => s + a.netValue, 0);
  return t > 0 ? pos.reduce((s, a) => s + (a.netValue / t) ** 2, 0) : null;
}

/**
 * Group net flow by member class (e.g. foreign/domestic or a retail-broker proxy list).
 * classify(broker) -> 'foreign' | 'domestic' | 'retail' | ... Returns net value and share of total value. [E-061]
 */
function groupFlow(agg, classify, totalValue) {
  const g = {};
  for (const a of agg) {
    const c = classify(a.broker) || 'unknown';
    g[c] = g[c] || { netValue: 0, buyValue: 0, sellValue: 0 };
    g[c].netValue += a.netValue; g[c].buyValue += a.buyValue; g[c].sellValue += a.sellValue;
  }
  for (const c of Object.keys(g)) g[c].share = totalValue > 0 ? g[c].netValue / totalValue : null;
  return g;
}

/** Day-by-day topNetShare series for multi-day behaviour. */
function dailySeries(rows, totals, n = 5) {
  const byDate = new Map();
  for (const r of rows) (byDate.get(r.date) || byDate.set(r.date, []).get(r.date)).push(r);
  const tot = new Map(totals.map((t) => [t.date, t.value]));
  return [...byDate.keys()].sort().map((d) => ({ date: d, share: topNetShare(aggregate(byDate.get(d)), tot.get(d), n) }));
}

/** Consecutive trailing days with share >= threshold (accumulation streak) or <= -threshold. */
function streak(series, threshold = 0.05) {
  let acc = 0, dist = 0;
  for (let i = series.length - 1; i >= 0; i--) { if (ok(series[i].share) && series[i].share >= threshold) acc++; else break; }
  for (let i = series.length - 1; i >= 0; i--) { if (ok(series[i].share) && series[i].share <= -threshold) dist++; else break; }
  return { accumulationDays: acc, distributionDays: dist };
}

/**
 * Broker rotation: mean Jaccard similarity of consecutive days' top-k net buyer sets.
 * Low value = leadership rotates across members; high = the same members persistently buy.
 */
function rotation(rows, k = 5) {
  const byDate = new Map();
  for (const r of rows) (byDate.get(r.date) || byDate.set(r.date, []).get(r.date)).push(r);
  const sets = [...byDate.keys()].sort().map((d) => new Set(rank(aggregate(byDate.get(d)), k).buyers.map((b) => b.broker)));
  if (sets.length < 2) return null;
  let s = 0;
  for (let i = 1; i < sets.length; i++) {
    const inter = [...sets[i]].filter((x) => sets[i - 1].has(x)).length;
    const uni = new Set([...sets[i], ...sets[i - 1]]).size;
    s += uni ? inter / uni : 0;
  }
  return s / (sets.length - 1);
}

/**
 * Classify flow phase with price confirmation (same semantics as lib/engine/bandar.js):
 * accumulation + price up = markup; accumulation + flat/down = quiet accumulation, etc.
 */
function phase(share, priceChangePct, { acc = 0.05, big = 0.15, flatPct = 2 } = {}) {
  if (!ok(share)) return { signal: 'unknown', phase: null };
  const signal = share >= big ? 'big_accumulation' : share >= acc ? 'accumulation' : share <= -big ? 'big_distribution' : share <= -acc ? 'distribution' : 'neutral';
  if (signal === 'neutral' || !ok(priceChangePct)) return { signal, phase: signal === 'neutral' ? 'neutral' : null };
  const ph = signal.endsWith('accumulation') ? (priceChangePct > flatPct ? 'markup' : 'quiet_accumulation') : (priceChangePct < -flatPct ? 'markdown' : 'quiet_distribution');
  return { signal, phase: ph };
}

/** Whether the latest close sits above the top buyers' weighted average buy price (their position is in profit). */
function buyerCostBasis(agg, close, n = 5) {
  const { buyers } = rank(agg, n);
  const vol = buyers.reduce((s, b) => s + b.buyVolume, 0);
  if (!(vol > 0)) return null;
  const avg = buyers.reduce((s, b) => s + b.buyValue, 0) / vol;
  return { avgBuyPrice: avg, closeVsAvg: close / avg - 1 };
}

/** Volume anomaly: z-score of today's value vs the prior n sessions (log scale, robust to skew). */
function valueAnomaly(values, n = 20) {
  if (values.length < n + 1) return null;
  const hist = values.slice(-n - 1, -1).filter((v) => v > 0).map(Math.log);
  const today = values[values.length - 1];
  if (hist.length < 5 || !(today > 0)) return null;
  const m = hist.reduce((s, x) => s + x, 0) / hist.length;
  const sd = Math.sqrt(hist.reduce((s, x) => s + (x - m) ** 2, 0) / (hist.length - 1));
  return sd ? (Math.log(today) - m) / sd : null;
}

module.exports = { aggregate, rank, topNetShare, buyConcentration, netBuyHHI, groupFlow, dailySeries, streak, rotation, phase, buyerCostBasis, valueAnomaly };
