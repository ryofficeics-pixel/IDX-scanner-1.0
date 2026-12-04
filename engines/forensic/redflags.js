'use strict';

// Trading/ownership risk patterns (INDEPENDENT definitions modelled on the pattern families Vestora
// publishes on /red-flag and /forensik [E-100]). Pattern != accusation; outputs carry the numbers used.

const ok = (x) => typeof x === 'number' && Number.isFinite(x);

/** Holder count multiplied while price fell: e.g. 365,573 -> 808,353 (2.2x) with price -47.31%. [E-101] */
function holderSurgeOnDecline({ holdersStart, holdersEnd, priceStart, priceEnd }, { minRatio = 1.6, maxPriceChange = -0.3 } = {}) {
  if (![holdersStart, holdersEnd, priceStart, priceEnd].every(ok) || holdersStart <= 0 || priceStart <= 0) return null;
  const ratio = holdersEnd / holdersStart, change = priceEnd / priceStart - 1;
  return { ratio, priceChange: change, flagged: ratio >= minRatio && change <= maxPriceChange };
}

/** Share of the trailing-year traded value concentrated in its top-k sessions (e.g. "66% in 10 days"). */
function valueConcentration(values, k = 10, threshold = 0.5) {
  const v = values.filter((x) => ok(x) && x > 0);
  if (v.length < k * 3) return null;
  const total = v.reduce((a, b) => a + b, 0);
  const top = [...v].sort((a, b) => b - a).slice(0, k).reduce((a, b) => a + b, 0);
  return { share: top / total, flagged: top / total >= threshold };
}

/** Largest rally (trough->peak) inside a window and drawdown from that peak to the last close. */
function rallyAndCrash(bars) {
  let minI = 0, best = { gain: 0, from: 0, to: 0 };
  for (let i = 1; i < bars.length; i++) {
    if (bars[i].low < bars[minI].low) minI = i;
    const g = bars[i].high / bars[minI].low - 1;
    if (g > best.gain) best = { gain: g, from: minI, to: i };
  }
  const peak = bars[best.to].high, lastClose = bars[bars.length - 1].close;
  return { gain: best.gain, fromDate: bars[best.from].date, toDate: bars[best.to].date, drawdownFromPeak: 1 - lastClose / peak };
}

/** Max consecutive sessions closing at the ARA limit. limits[i] = {ara} for bar i. */
function consecutiveAra(bars, limits) {
  let run = 0, best = 0;
  for (let i = 0; i < bars.length; i++) {
    if (limits[i] && bars[i].close >= limits[i].ara) { run++; best = Math.max(best, run); } else run = 0;
  }
  return best;
}

/** Share of net buying during a rally captured by the top-2 net buyers (e.g. "80% from BK, IF"). */
function twoBrokerDominance(aggregatedNet, threshold = 0.6) {
  const pos = aggregatedNet.filter((a) => a.netValue > 0).sort((a, b) => b.netValue - a.netValue);
  const total = pos.reduce((s, a) => s + a.netValue, 0);
  if (!(total > 0)) return null;
  const top2 = pos.slice(0, 2);
  const share = top2.reduce((s, a) => s + a.netValue, 0) / total;
  return { brokers: top2.map((a) => a.broker), share, flagged: share >= threshold };
}

/** Estimated real free float: official public float minus public holdings whose owner is not identifiable. [E-102] */
function realFreeFloat({ publicPct, unidentifiedPct }, threshold = 0.1) {
  if (!ok(publicPct)) return null;
  const est = Math.max(0, publicPct - (unidentifiedPct || 0));
  return { estimate: est, flagged: est < threshold };
}

/** Count of pattern hits out of the evaluated set, e.g. "4 dari 8 pola". */
function patternTally(flags) {
  const evaluated = Object.values(flags).filter((f) => f != null);
  return { hits: evaluated.filter(Boolean).length, evaluated: evaluated.length };
}

module.exports = { holderSurgeOnDecline, valueConcentration, rallyAndCrash, consecutiveAra, twoBrokerDominance, realFreeFloat, patternTally };
