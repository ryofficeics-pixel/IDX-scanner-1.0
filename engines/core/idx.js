'use strict';

// IDX market microstructure: tick size (fraksi harga), lot, auto-rejection limits, fees.
// Evidence IDs refer to VESTORA-ENGINE-RESEARCH/research/EVIDENCE_LOG.md.

const LOT = 100;
const MIN_PRICE = 50; // regular/main board floor (acceleration board differs; not modelled)

/** IDX tick size for a price (Rp). Bands per IDX regulation II-A. */
function tickSize(price) {
  const p = Number(price);
  if (!Number.isFinite(p) || p <= 0) return null;
  if (p < 200) return 1;
  if (p < 500) return 2;
  if (p < 2000) return 5;
  if (p < 5000) return 10;
  return 25;
}

/** Round a price onto the IDX tick grid. mode: 'down' | 'up' | 'nearest'. */
function roundToTick(price, mode = 'nearest') {
  const p = Number(price);
  if (!Number.isFinite(p) || p <= 0) return null;
  const t = tickSize(p);
  const q = p / t;
  const eps = 1e-9;
  let n;
  if (mode === 'down') n = Math.floor(q + eps);
  else if (mode === 'up') n = Math.ceil(q - eps);
  else n = Math.round(q);
  let r = n * t;
  // Re-check when rounding crossed into a band with a different tick.
  const t2 = tickSize(r);
  if (t2 !== t) {
    const q2 = p / t2;
    r = (mode === 'down' ? Math.floor(q2 + eps) : mode === 'up' ? Math.ceil(q2 - eps) : Math.round(q2)) * t2;
  }
  return r;
}

/** Number of ticks between two prices walking the grid (a <= b). */
function ticksBetween(a, b) {
  let lo = roundToTick(Math.min(a, b), 'nearest');
  const hi = roundToTick(Math.max(a, b), 'nearest');
  let n = 0;
  while (lo < hi && n < 100000) { lo += tickSize(lo); n += 1; }
  return n;
}

// Auto-rejection regimes. ARA bands are long-standing; ARB changed several times.
// Dates are effective dates as understood from IDX announcements; VERIFY against IDX circulars
// before relying on pre-2025 backtests (see UNKNOWN_AND_UNVERIFIED.md, U-07).
const ARB_REGIMES = [
  { from: '1900-01-01', arb: 'symmetric' },
  { from: '2020-03-10', arb: 0.10 },
  { from: '2020-03-13', arb: 0.07 },
  { from: '2023-06-05', arb: 0.15 },
  { from: '2023-09-04', arb: 'symmetric' },
  { from: '2025-04-08', arb: 0.15 },
];

function araPct(prevClose) {
  if (prevClose <= 200) return 0.35;
  if (prevClose <= 5000) return 0.25;
  return 0.20;
}

function arbPctOn(prevClose, date) {
  const d = date || '9999-12-31';
  let regime = ARB_REGIMES[0];
  for (const r of ARB_REGIMES) if (r.from <= d) regime = r;
  return regime.arb === 'symmetric' ? araPct(prevClose) : regime.arb;
}

/**
 * Daily auto-rejection limits from the previous close. [E-001]
 * ARA rounds down to the tick grid, ARB rounds up; ARB never below MIN_PRICE.
 */
function priceLimits(prevClose, { date, araOverride, arbOverride } = {}) {
  const p = Number(prevClose);
  if (!Number.isFinite(p) || p <= 0) return null;
  const up = araOverride ?? araPct(p);
  const dn = arbOverride ?? arbPctOn(p, date);
  const ara = roundToTick(p * (1 + up), 'down');
  const arb = Math.max(MIN_PRICE, roundToTick(p * (1 - dn), 'up'));
  return { ara, arb, araPct: up, arbPct: dn };
}

/** Position of price inside [arb, ara] in 0..1. [E-001] */
function limitPosition(price, limits) {
  if (!limits || limits.ara === limits.arb) return null;
  return (price - limits.arb) / (limits.ara - limits.arb);
}

const DEFAULT_FEES = Object.freeze({ buy: 0.0015, sell: 0.0025 }); // Vestora defaults [E-010]; broker-specific

/** Break-even sell price after fees, rounded up to a placeable tick. [E-010] */
function breakEven(buyPrice, fees = DEFAULT_FEES) {
  const theoretical = (buyPrice * (1 + fees.buy)) / (1 - fees.sell);
  const price = roundToTick(theoretical, 'up');
  return { theoretical, price, ticksAbove: ticksBetween(buyPrice, price), pctAbove: price / buyPrice - 1 };
}

/** Round shares down to whole lots. */
function toLots(shares) {
  return Math.floor(Math.max(0, shares) / LOT);
}

module.exports = { LOT, MIN_PRICE, DEFAULT_FEES, ARB_REGIMES, tickSize, roundToTick, ticksBetween, araPct, arbPctOn, priceLimits, limitPosition, breakEven, toLots };
