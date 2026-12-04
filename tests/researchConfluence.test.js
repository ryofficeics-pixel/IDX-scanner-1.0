'use strict';

process.env.TV_CHART_DISABLED = '1'; // keep tests off the live TradingView socket

const test = require('node:test');
const assert = require('node:assert/strict');
const { researchConfluence, applyConfluence } = require('../lib/engine/researchConfluence');
const idx = require('../engines/core/idx');

function series(n, f, volume = 5e6) {
  return Array.from({ length: n }, (_, i) => {
    const c = idx.roundToTick(f(i));
    return { date: new Date(Date.UTC(2025, 0, 1) + i * 864e5).toISOString().slice(0, 10), open: c, high: idx.roundToTick(c * 1.01, 'up'), low: idx.roundToTick(c * 0.99, 'down'), close: c, volume };
  });
}

test('downtrend is vetoed and graded C; plan prices sit on the tick grid', () => {
  const down = series(260, (i) => 2000 * Math.exp(-0.003 * i) * (1 + 0.03 * Math.sin(i / 5)));
  const c = researchConfluence(down, []);
  assert.equal(c.available, true);
  assert.ok(c.vetoes.some((v) => v.startsWith('Tren turun')));
  assert.equal(c.grade, 'C');
  for (const k of ['entry', 'stop', 'tp1', 'tp2']) assert.equal(idx.roundToTick(c.plan[k], 'nearest'), c.plan[k]);
  assert.ok(c.plan.stop < c.plan.entry && c.plan.tp1 > c.plan.entry);
});

test('illiquid names are vetoed', () => {
  const up = series(260, (i) => 300 + i, 100);
  assert.ok(researchConfluence(up, []).vetoes.some((v) => v.startsWith('Likuiditas')));
});

test('short history -> unavailable, signal untouched', () => {
  const c = researchConfluence(series(50, () => 1000), []);
  assert.equal(c.available, false);
  const sig = { action: 'STRONG_BUY', category: 'STRONG_BUY', reasons: [], warnings: [] };
  applyConfluence(sig, c);
  assert.equal(sig.action, 'STRONG_BUY');
});

const conf = (over) => ({ available: true, score: 80, grade: 'A', confirmations: ['x'], vetoes: [], warnings: [], notes: [], plan: { entry: 100, stop: 95, tp1: 112, tp2: 115, rewardRisk: 2.4 }, ...over });

test('gate: STRONG_BUY with veto is downgraded to BUY with the reason', () => {
  const sig = { action: 'STRONG_BUY', category: 'STRONG_BUY', reasons: [], warnings: [] };
  applyConfluence(sig, conf({ grade: 'C', vetoes: ['Tren turun (harga < MA50 < MA200)'] }));
  assert.equal(sig.action, 'BUY'); assert.equal(sig.category, 'TOP_BUY'); assert.equal(sig.researchAdjustment, 'downgraded');
  assert.ok(sig.warnings[0].includes('Tren turun'));
});

test('gate: BUY + grade A + quality is upgraded; WATCH/HOLD never upgraded; HIGH risk never upgraded', () => {
  const buy = { action: 'BUY', category: 'TOP_BUY', riskLevel: 'LOW', dataQuality: 90, confidence: 70, reasons: [], warnings: [] };
  applyConfluence(buy, conf());
  assert.equal(buy.action, 'STRONG_BUY'); assert.equal(buy.category, 'STRONG_BUY'); assert.deepEqual(buy.tradePlan, conf().plan);
  const watch = { action: 'WATCH', category: 'TOP_GAINER', riskLevel: 'LOW', dataQuality: 90, confidence: 90, reasons: [], warnings: [] };
  applyConfluence(watch, conf()); assert.equal(watch.action, 'WATCH');
  const risky = { action: 'BUY', category: 'TOP_BUY', riskLevel: 'HIGH', dataQuality: 90, confidence: 90, reasons: [], warnings: [] };
  applyConfluence(risky, conf()); assert.equal(risky.action, 'BUY');
  const lowConf = { action: 'BUY', category: 'TOP_BUY', riskLevel: 'LOW', dataQuality: 90, confidence: 50, reasons: [], warnings: [] };
  applyConfluence(lowConf, conf()); assert.equal(lowConf.action, 'BUY');
});

test('annotate mode attaches research and plan without changing the action', () => {
  const sig = { action: 'STRONG_BUY', category: 'STRONG_BUY', reasons: [], warnings: [] };
  applyConfluence(sig, conf({ grade: 'C', vetoes: ['v'] }), 'annotate');
  assert.equal(sig.action, 'STRONG_BUY'); assert.ok(sig.research); assert.ok(sig.tradePlan);
  const off = { action: 'BUY' }; applyConfluence(off, conf(), 'off'); assert.equal(off.research, undefined);
});
