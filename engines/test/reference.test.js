'use strict';

// Regression tests against reference observations recorded from Vestora's public pages
// (EVIDENCE_LOG.md). Tolerance: displayed values are rounded to Rp 1 / 0.01%.

const test = require('node:test');
const assert = require('node:assert/strict');
const idx = require('../core/idx');
const v = require('../valuation/intrinsic');
const ind = require('../technical/indicators');
const rel = require('../fundamental/relative');

const near = (a, b, tol = 0.6) => assert.ok(a != null && Math.abs(a - b) <= tol, `${a} != ${b}`);

test('E-001 ARA/ARB limits: BBCA prev 6175 -> ARB 5250 / ARA 7400; MPIX prev 175 -> 149 / 236', () => {
  assert.deepEqual([idx.priceLimits(6175, { date: '2026-12-03' }).arb, idx.priceLimits(6175, { date: '2026-12-03' }).ara], [5250, 7400]);
  assert.deepEqual([idx.priceLimits(175, { date: '2026-12-03' }).arb, idx.priceLimits(175, { date: '2026-12-03' }).ara], [149, 236]);
  near(idx.limitPosition(5950, idx.priceLimits(6175, { date: '2026-12-03' })) * 100, 33, 0.6);
  near(idx.limitPosition(166, idx.priceLimits(175, { date: '2026-12-03' })) * 100, 20, 0.6);
});

test('E-002 52-week position: BBCA 4740..8400 at 5950 -> 33%', () => {
  const bars = [{ date: 'a', high: 8400, low: 8000, close: 8100 }, { date: 'b', high: 6000, low: 4740, close: 5000 }, { date: 'c', high: 6200, low: 5925, close: 5950 }];
  near(ind.rangePosition(bars).position * 100, 33, 0.5);
});

test('E-007 Fibonacci from 4712 to 6200', () => {
  const f = ind.fibonacci(4712, 6200);
  near(f[0.5], 5456); near(f[0.618], 5280); near(f[0.786], 5030);
});

test('E-010 break-even 8925 with 0.15%/0.25% fees -> theoretical 8961, placeable 8975 (+2 ticks, +0.56%)', () => {
  const b = idx.breakEven(8925);
  near(b.theoretical, 8961); assert.equal(b.price, 8975); assert.equal(b.ticksAbove, 2); near(b.pctAbove * 100, 0.56, 0.005);
});

test('E-014 sector premium: PBV 2.70 vs 0.77 -> +251%; PE 12.6 vs 8.4 -> +50%', () => {
  near(rel.premium(2.70, 0.77) * 100, 251, 0.7);
  near(rel.premium(12.6, 8.4) * 100, 50, 0.01);
});

// [price, eps, bvps, dps, g, r, gT] -> observed {graham, dcf, lynch, gordon, combined, used}
const CASES = [
  [[5950, 472, 2201, 315, 10.5, 11, 4], [4835, 7807, 7455, 5766, 6585, 4]],
  [[5950, 472, 2201, 315, 6, 11, 4], [4835, 6484, 5331, 4056, 5356, 4]],
  [[5950, 472, 2201, 315, 10.5, 11, 2], [4835, 6424, 7455, 5766, 6101, 4]],
  [[5950, 472, 2201, 315, 10.5, 14, 4], [4835, 5399, 7455, 3789, 5347, 4]],
  [[5950, 472, 2201, 0, 10.5, 11, 4], [4835, 7807, 4956, null, 6166, 3]],
  [[5950, 1000, 2201, 315, 10.5, 11, 4], [7037, 16540, 15794, 5766, 11860, 4]],
  [[10000, 472, 2201, 315, 10.5, 11, 4], [4835, 7807, 6443, 5766, 6383, 4]],
  [[5950, 472, 2201, 315, 20, 11, 4], [4835, 11352, 11800, 6678, 8878, 4]],
  [[5950, -10, 2201, 315, 10.5, 11, 4], [null, null, null, 5766, 5766, 1]],
  [[5950, 472, 2201, 315, 10.5, 4, 4], [4835, null, 7455, null, 5999, 2]],
  [[5950, 472, 2201, 315, 20, 14, 4], [4835, 7738, 11800, 4174, 7112, 4]],
  [[5950, 472, 2201, 315, 20, 20, 4], [4835, 4614, 11800, 2385, 5661, 4]],
  [[5950, 472, 2201, 315, 12, 11, 4], [4835, 8295, 8163, 6678, 7080, 4]],
  [[5950, 472, 2201, 315, 12, 8, 4], [4835, 14752, 8163, 16695, 11344, 4]],
  [[5950, 472, 2201, 0, 24, 11, 4], [4835, 13201, 11328, null, 10118, 3]],
  [[5950, 472, 2201, 0, 26, 11, 4], [4835, 14215, 11800, null, 10680, 3]],
  [[5950, 472, 2201, 0, 0, 11, 4], [4835, 5020, 3776, null, 4651, 3]],
  [[5950, 472, 2201, 0, -5, 11, 4], [4835, 4025, 3776, null, 4216, 3]],
  [[5950, 472, -100, 315, 10.5, 11, 4], [null, 7807, 7455, 5766, 7169, 3]],
  [[5950, 472, 2201, 315, 10.5, 11, 11], [4835, null, 7455, 5766, 5928, 3]],
  [[5950, 472, 2201, 315, 10.5, 11, 10.9], [4835, 436979, 7455, 5766, 156796, 4]],
  [[5950, 472, 2201, 315, 1, 11, 4], [4835, 5243, 3776, 3015, 4402, 4]],
  [[5950, 472, 2201, 315, 0, 11, 4], [4835, 5020, 3776, 2864, 4294, 4]],
  [[5950, 472, 2201, 315, -10, 11, 4], [4835, 3206, 3776, 1870, 3460, 4]],
  [[5950, 472, 2201, 315, -30, 11, 4], [4835, 1211, 3776, 1030, 2594, 4]],
  [[5950, 0, 2201, 315, 10.5, 11, 4], [null, null, null, 5766, 5766, 1]],
  [[0, 472, 2201, 315, 10.5, 11, 4], [4835, 7807, 4956, 5766, 6086, 4]],
  [[5950, 472, 2201, 315, 10.5, 0, -2], [4835, 35120, 7455, null, 18740, 3]],
];

test('E-020..E-025 valuation calculator reproduces 28 observed input/output cases', () => {
  for (const [[price, eps, bvps, dps, growthPct, discountPct, terminalPct], exp] of CASES) {
    const r = v.blend({ price, eps, bvps, dps, growthPct, discountPct, terminalPct });
    const got = [r.methods.graham, r.methods.dcf, r.methods.lynch, r.methods.gordon, r.value];
    exp.slice(0, 5).forEach((e, i) => {
      if (e === null) assert.equal(got[i], null, `case ${[price, eps, growthPct, discountPct, terminalPct]} idx ${i}`);
      else near(got[i], e, 0.6);
    });
    assert.equal(r.used, exp[5]);
  }
});

test('E-025 DCF sensitivity grids: all 50 observed cells (gT 4% and 2%)', () => {
  const g = v.dcfSensitivity({ eps: 472, terminalPct: 4 });
  const obs4 = '9104 9921 10797 11736 12742 7576 8244 8960 9728 10550 6484 7047 7649 8295 8986 5666 6149 6667 7222 7814 5030 5452 5904 6388 6905'.split(' ').map(Number);
  g.flat().forEach((x, i) => near(x, obs4[i]));
  const obs2 = '6931 7534 8181 8874 9615 6048 6566 7121 7716 8351 5362 5814 6298 6816 7370 4813 5213 5641 6098 6587 4365 4722 5104 5512 5948'.split(' ').map(Number);
  v.dcfSensitivity({ eps: 472, terminalPct: 2 }).flat().forEach((x, i) => near(x, obs2[i]));
});

test('E-001b tick grid', () => {
  assert.deepEqual([idx.tickSize(199), idx.tickSize(200), idx.tickSize(499), idx.tickSize(500), idx.tickSize(1995), idx.tickSize(2000), idx.tickSize(4990), idx.tickSize(5000)], [1, 2, 2, 5, 5, 10, 10, 25]);
  assert.equal(idx.roundToTick(4996, 'up'), 5000);
  assert.equal(idx.roundToTick(201, 'down'), 200);
});
