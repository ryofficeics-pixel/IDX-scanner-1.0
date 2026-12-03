'use strict';

const { median, mean, stdev, percentileRank } = require('../core/stats');

/**
 * Sector median for a metric; null when the sector has fewer than minMembers valid values. [E-014]
 * Vestora: "Sektor yang anggotanya terlalu sedikit tidak punya median" (threshold UNKNOWN, U-03).
 */
function sectorMedian(rows, metric, { minMembers = 5, positiveOnly = false } = {}) {
  const v = rows.map((r) => r[metric]).filter((x) => typeof x === 'number' && Number.isFinite(x) && (!positiveOnly || x > 0));
  return v.length >= minMembers ? median(v) : null;
}

/**
 * Premium of a value over a sector median: value/median - 1. [E-014: PBV 2.70 vs 0.77 -> +251%]
 * Returns null ("tidak bisa dibandingkan") when either side is unknown or median <= 0.
 */
function premium(value, med) {
  if (typeof value !== 'number' || !Number.isFinite(value) || !(med > 0)) return null;
  return value / med - 1;
}

/**
 * Historical valuation band: where the current multiple sits versus its own history. [E-015]
 * history: array of numbers (e.g. monthly PE). Returns mean, sigma, bands, z, percentile.
 */
function historicalBand(history, current) {
  const m = mean(history), s = stdev(history);
  if (m == null || s == null) return null;
  return {
    mean: m, sigma: s,
    bands: { minus2: m - 2 * s, minus1: m - s, plus1: m + s, plus2: m + 2 * s },
    z: (current - m) / s,
    percentile: percentileRank(history, current),
  };
}

module.exports = { sectorMedian, premium, historicalBand };
