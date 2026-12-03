'use strict';

// Composite 0..100 score (INDEPENDENT design informed by observed Vestora behaviour):
//  * components with unknown inputs are excluded and their weight forfeited ("bobotnya hangus,
//    bukan dihitung nol") [E-080]
//  * completeness = available weight / total weight
//  * overall = mean of the group scores that exist (Vestora: overall ~ mean(fundamental, technical),
//    H-11, 2 observations)
//  * rating bands are configurable; defaults sit inside the band edges observed on the screener (H-12)

const ok = (x) => typeof x === 'number' && Number.isFinite(x);
const clamp = (x, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, x));

/** Piecewise-linear map of a raw value onto 0..100 between `bad` and `good` (either order). */
function linear(value, bad, good) {
  if (!ok(value)) return null;
  return clamp(((value - bad) / (good - bad)) * 100);
}

/** Map a sector-relative premium (value/median - 1) to 0..100; lowerIsBetter for PE/PBV. */
function relative(premium, { lowerIsBetter = false, span = 1 } = {}) {
  if (!ok(premium)) return null;
  const x = lowerIsBetter ? -premium : premium;
  return clamp(50 + 50 * Math.tanh(x / span));
}

const DEFAULT_COMPONENTS = [
  { key: 'roe', group: 'fundamental', weight: 1.2, score: (m) => linear(m.roe, 0, 0.25) },
  { key: 'roa', group: 'fundamental', weight: 0.8, score: (m) => linear(m.roa, 0, 0.1) },
  { key: 'piotroski', group: 'fundamental', weight: 1, score: (m) => (ok(m.piotroski) ? (m.piotroski / 9) * 100 : null) },
  { key: 'earningsGrowth', group: 'fundamental', weight: 0.8, score: (m) => linear(m.earningsGrowthYoY, -0.2, 0.3) },
  { key: 'der', group: 'fundamental', weight: 0.8, score: (m) => linear(m.der, 2, 0) },
  { key: 'pePremium', group: 'fundamental', weight: 0.8, score: (m) => relative(m.pePremium, { lowerIsBetter: true }) },
  { key: 'pbvPremium', group: 'fundamental', weight: 0.6, score: (m) => relative(m.pbvPremium, { lowerIsBetter: true }) },
  { key: 'trend', group: 'technical', weight: 1, score: (m) => (m.trend === 'up' ? 85 : m.trend === 'down' ? 15 : m.trend === 'mixed' ? 50 : null) },
  { key: 'rsi', group: 'technical', weight: 0.6, score: (m) => (ok(m.rsi) ? clamp(100 - Math.abs(m.rsi - 55) * 2.5) : null) },
  { key: 'momentum', group: 'technical', weight: 0.8, score: (m) => linear(m.momentum60, -0.2, 0.3) },
  { key: 'foreignNet20', group: 'technical', weight: 0.8, score: (m) => relative(m.foreignNet20Share, { span: 0.1 }) },
];

const DEFAULT_BANDS = [{ min: 62, label: 'Baik' }, { min: 44, label: 'Netral' }, { min: -Infinity, label: 'Lemah' }];

function score(metrics, { components = DEFAULT_COMPONENTS, bands = DEFAULT_BANDS } = {}) {
  const groups = {};
  let totalW = 0, usedW = 0;
  const detail = [];
  for (const c of components) {
    totalW += c.weight;
    const s = c.score(metrics);
    detail.push({ key: c.key, group: c.group, weight: c.weight, score: ok(s) ? s : null });
    if (!ok(s)) continue;
    usedW += c.weight;
    const g = (groups[c.group] = groups[c.group] || { w: 0, v: 0 });
    g.w += c.weight; g.v += c.weight * s;
  }
  const groupScores = Object.fromEntries(Object.entries(groups).map(([k, g]) => [k, g.v / g.w]));
  const gs = Object.values(groupScores);
  const overall = gs.length ? gs.reduce((a, b) => a + b, 0) / gs.length : null;
  const rating = ok(overall) ? bands.find((b) => overall >= b.min).label : null;
  const scored = detail.filter((d) => d.score != null).sort((a, b) => (b.score - 50) * b.weight - (a.score - 50) * a.weight);
  return {
    overall, rating, groups: groupScores,
    completeness: totalW ? usedW / totalW : 0,
    missing: detail.filter((d) => d.score == null).map((d) => d.key),
    drivers: { up: scored.filter((d) => d.score > 50).slice(0, 3).map((d) => d.key), down: scored.filter((d) => d.score < 50).reverse().slice(0, 3).map((d) => d.key) },
    detail,
  };
}

module.exports = { score, linear, relative, DEFAULT_COMPONENTS, DEFAULT_BANDS };
