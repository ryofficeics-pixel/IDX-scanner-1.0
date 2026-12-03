'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluateMomentumLeader } = require('../lib/engine/momentumLeader');

function series(count, startPrice, dailyPct, { lastVolume = 1e7, lastBar } = {}) {
  const rows = [];
  let price = startPrice;
  const start = Date.UTC(2025, 0, 1);
  for (let i = 0; i < count; i++) {
    price *= 1 + dailyPct;
    rows.push({ date:new Date(start + i * 86400000).toISOString().slice(0, 10), open:price * 0.995, high:price * 1.01, low:price * 0.99, close:price, volume:1e7 });
  }
  const last = rows[rows.length - 1];
  Object.assign(last, { volume:lastVolume }, lastBar ? lastBar(last, rows) : {});
  return rows;
}

const NOW = new Date('2026-12-01T12:00:00+07:00');

test('leader breakout in healthy market is STRONG_BUY with stop and exit plan', () => {
  const ihsg = series(260, 7000, 0.0005);
  const stock = series(260, 1000, 0.004, {
    lastVolume:3e7,
    lastBar:(last, rows) => {
      const prevHigh = Math.max(...rows.slice(-56, -1).map((r) => r.high));
      const close = prevHigh * 1.03;
      return { open:prevHigh * 0.99, high:close * 1.002, low:prevHigh * 0.985, close };
    },
  });
  const r = evaluateMomentumLeader('TEST', stock, ihsg, NOW);
  assert.equal(r.action, 'STRONG_BUY', r.rejectReasons.join('; '));
  assert.equal(r.trigger, 'BREAKOUT_55D');
  assert.ok(r.plan.stopLoss < r.lastClose);
  assert.ok(r.relativeStrength3M >= 15);
});

test('weak market regime disables STRONG_BUY', () => {
  const ihsg = series(260, 7000, -0.002);
  const stock = series(260, 1000, 0.004, { lastVolume:3e7 });
  const r = evaluateMomentumLeader('TEST', stock, ihsg, NOW);
  assert.equal(r.action, 'NONE');
  assert.ok(r.rejectReasons.some((x) => x.includes('IHSG di bawah MA50')));
});

test('no volume surge and short history are rejected', () => {
  const ihsg = series(260, 7000, 0.0005);
  assert.equal(evaluateMomentumLeader('TEST', series(260, 1000, 0.004, { lastVolume:1e7 }), ihsg, NOW).action, 'NONE');
  assert.equal(evaluateMomentumLeader('TEST', series(150, 1000, 0.004), ihsg, NOW).rejectReasons[0], 'Riwayat harian < 200 bar');
});
