'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const idx = require('../core/idx');
const stats = require('../core/stats');
const ind = require('../technical/indicators');
const st = require('../fundamental/statements');
const rel = require('../fundamental/relative');
const bk = require('../bandarmology/broker');
const q = require('../quant/strategies');
const { runBacktest, momentumStrategy, randomStrategy, walkForward } = require('../backtest/engine');
const { performance } = require('../backtest/metrics');
const { score } = require('../scoring/composite');
const { evaluateCall, summarize } = require('../signals/callTracker');
const rf = require('../forensic/redflags');
const { createTools, verifyNumbers } = require('../ai/tools');

const near = (a, b, tol = 1e-6) => assert.ok(a != null && Math.abs(a - b) <= tol, `${a} != ${b}`);

// deterministic synthetic bars
function makeBars(n, { start = 1000, drift = 0.001, vol = 0.02, seed = 1, volume = 1e6, startDate = '2024-01-01' } = {}) {
  const r = stats.rng(seed);
  const out = []; let p = start; const d0 = new Date(startDate + 'T00:00:00Z');
  for (let i = 0; i < n; i++) {
    const o = p;
    p = Math.max(50, p * (1 + drift + (r() - 0.5) * 2 * vol));
    const hi = Math.max(o, p) * (1 + r() * 0.01), lo = Math.min(o, p) * (1 - r() * 0.01);
    const d = new Date(d0.getTime() + i * 864e5).toISOString().slice(0, 10);
    out.push({ date: d, open: idx.roundToTick(o), high: idx.roundToTick(hi, 'up'), low: idx.roundToTick(lo, 'down'), close: idx.roundToTick(p), volume });
  }
  return out;
}

test('ARB regime is point-in-time', () => {
  assert.equal(idx.arbPctOn(1000, '2021-06-01'), 0.07);
  assert.equal(idx.arbPctOn(1000, '2024-01-02'), 0.25);
  assert.equal(idx.arbPctOn(1000, '2026-01-02'), 0.15);
  assert.equal(idx.priceLimits(60, { date: '2026-01-02' }).arb, 51);
  assert.equal(idx.priceLimits(55, { date: '2026-01-02' }).arb, 50);
});

test('stats: pearson / median / percentile / z-test', () => {
  near(stats.pearson([1, 2, 3, 4], [2, 4, 6, 8]).r, 1);
  near(stats.pearson([1, 2, 3, 4], [8, 6, 4, 2]).r, -1);
  assert.equal(stats.median([3, 1, 2, 10]), 2.5);
  assert.equal(stats.percentileRank([1, 2, 3, 4], 3), 0.5);
  assert.ok(stats.twoProportionZ(60, 100, 40, 100) > 2.8);
  const m = stats.correlationMatrix({ A: [{ date: '1', close: 1 }, { date: '2', close: 2 }, { date: '3', close: 3 }, { date: '4', close: 2 }, { date: '5', close: 4 }], B: [{ date: '1', close: 2 }, { date: '2', close: 4 }, { date: '3', close: 6 }, { date: '4', close: 4 }, { date: '5', close: 8 }] });
  near(m.r[0][1], 1); assert.equal(m.n[0][1], 4);
});

test('indicators: SMA/EMA/RSI/MACD/ATR/stochastic basics', () => {
  assert.deepEqual(ind.sma([1, 2, 3, 4], 2), [null, 1.5, 2.5, 3.5]);
  const e = ind.ema([1, 2, 3, 4, 5], 3); near(e[2], 2); near(e[3], 3); near(e[4], 4);
  const up = Array.from({ length: 30 }, (_, i) => 100 + i);
  assert.equal(ind.rsi(up, 14)[29], 100);
  const zig = Array.from({ length: 40 }, (_, i) => (i % 2 ? 101 : 100));
  near(ind.rsi(zig, 14)[39], 50, 5);
  const up60 = Array.from({ length: 60 }, (_, i) => 100 + i);
  const m = ind.macd(up60); assert.ok(m.macd[59] > 0); assert.equal(m.signal[32], null); assert.ok(m.signal[33] != null);
  const flat = Array.from({ length: 20 }, (_, i) => ({ date: String(i), open: 10, high: 11, low: 9, close: 10 }));
  near(ind.atr(flat, 14)[19], 2);
  const s = ind.stochastic(flat, 14, 1, 3); near(s.k[19], 50); near(s.d[19], 50);
});

test('indicators: pivots, levels, breakout, divergence', () => {
  const bars = makeBars(300, { seed: 3 });
  const p = ind.pivots(bars, 3);
  assert.ok(p.highs.length > 5 && p.lows.length > 5);
  for (const h of p.highs) for (let j = h.i - 3; j <= h.i + 3; j++) if (j !== h.i) assert.ok(bars[j].high < h.price);
  const lv = ind.levels(bars);
  assert.ok(lv.every((l) => l.touches >= 2));
  const b = [...bars.slice(0, 61).map((x) => ({ ...x, close: 100 })), { ...bars[61], close: 101 }];
  assert.equal(ind.breakout(b, 60).isBreakout, true);
  // bullish divergence: lower low in price, higher low in oscillator
  const mk = (lows) => lows.map((l, i) => ({ date: String(i), open: l + 1, high: l + 2, low: l, close: l + 1 }));
  const series = mk([10, 9, 8, 7, 8, 9, 10, 11, 10, 9, 6, 9, 10, 11, 12]);
  const osc = series.map((_, i) => (i === 3 ? 20 : i === 10 ? 30 : 50));
  assert.ok(ind.divergence(series, osc, { k: 3 }).bullish);
});

test('statements: point-in-time filter, YTD->discrete, TTM', () => {
  const R = (fy, qt, end, pub, ni, rev) => ({ fiscalYear: fy, quarter: qt, periodEnd: end, publishedAt: pub, cumulative: true, values: { netIncome: ni, revenue: rev, equity: 1000, totalAssets: 5000, sharesOutstanding: 100, totalDebt: 200, currentAssets: 300, currentLiabilities: 150 } });
  const reps = [R(2024, 2, '2024-06-30', '2024-07-30', 40, 400), R(2024, 4, '2024-12-31', '2025-03-20', 100, 1000), R(2025, 1, '2025-03-31', '2025-04-30', 30, 300), R(2025, 2, '2025-06-30', '2025-07-30', 70, 700)];
  assert.equal(st.availableAsOf(reps, '2025-07-29').length, 3); // Q2-2025 not yet published
  const t = st.ttm(st.availableAsOf(reps, '2025-08-01'));
  assert.equal(t.netIncome, 70 + 100 - 40); assert.equal(t.basis, 'TTM');
  const dq = st.discreteQuarters(reps.filter((r) => r.fiscalYear === 2025));
  assert.equal(dq[1].discrete.netIncome, 40);
  const r = st.ratios(reps, '2025-08-01', { price: 26 });
  near(r.eps, 1.3); near(r.roe, 0.13); near(r.pe, 20); near(r.der, 0.2); near(r.currentRatio, 2);
  assert.equal(st.ratios(reps, '2025-08-01', { price: 26, sector: 'bank' }).der, null);
  assert.equal(r.revenueGrowthYoY, null); // prior-year TTM needs FY2023, which is absent -> null, not a guess
});

test('piotroski: 9 tests, missing -> null', () => {
  const F = (fy, pub, v) => ({ fiscalYear: fy, quarter: 4, periodEnd: `${fy}-12-31`, publishedAt: pub, values: v });
  const a = { netIncome: 50, totalAssets: 1000, cfo: 40, longTermDebt: 300, currentAssets: 200, currentLiabilities: 200, sharesOutstanding: 100, grossProfit: 300, revenue: 1000 };
  const b = { netIncome: 80, totalAssets: 1000, cfo: 120, longTermDebt: 200, currentAssets: 300, currentLiabilities: 200, sharesOutstanding: 100, grossProfit: 400, revenue: 1100 };
  const p = st.piotroski([F(2023, '2024-03-01', a), F(2024, '2025-03-01', b)], '2025-04-01');
  assert.equal(p.score, 9); assert.equal(p.available, 9);
  assert.equal(st.piotroski([F(2023, '2024-03-01', a), F(2024, '2025-03-01', b)], '2025-02-01'), null);
});

test('relative: sector median min members, historical band', () => {
  assert.equal(rel.sectorMedian([{ pe: 1 }, { pe: 2 }], 'pe'), null);
  assert.equal(rel.sectorMedian([1, 2, 3, 4, 5].map((pe) => ({ pe })), 'pe'), 3);
  const b = rel.historicalBand([10, 12, 14, 16, 18], 10);
  near(b.mean, 14); assert.ok(b.z < -1); assert.equal(b.percentile, 0);
});

test('bandarmology: aggregation, top-N share, concentration, groups, phase, rotation', () => {
  const rows = [
    { date: 'd1', broker: 'ZP', buyValue: 600, buyVolume: 6, sellValue: 100, sellVolume: 1 },
    { date: 'd1', broker: 'YP', buyValue: 100, buyVolume: 1, sellValue: 400, sellVolume: 4 },
    { date: 'd1', broker: 'XL', buyValue: 300, buyVolume: 3, sellValue: 500, sellVolume: 5 },
    { date: 'd2', broker: 'ZP', buyValue: 500, buyVolume: 5, sellValue: 0, sellVolume: 0 },
    { date: 'd2', broker: 'XL', buyValue: 0, buyVolume: 0, sellValue: 500, sellVolume: 5 },
  ];
  const agg = bk.aggregate(rows.filter((r) => r.date === 'd1'));
  near(bk.topNetShare(agg, 1000, 1), (500 - 300) / 1000);
  near(bk.topNetShare(agg, 1000, 5), (500 - 300 - 200) / 1000);
  near(bk.buyConcentration(agg, 1), 0.6);
  const zp = agg.find((a) => a.broker === 'ZP'); near(zp.avgBuy, 100);
  const g = bk.groupFlow(agg, (b) => (b === 'ZP' || b === 'YP' ? 'foreign' : 'domestic'), 1000);
  near(g.foreign.netValue, 200); near(g.domestic.share, -0.2);
  assert.equal(bk.phase(0.2, 5).phase, 'markup');
  assert.equal(bk.phase(0.06, 0).phase, 'quiet_accumulation');
  assert.equal(bk.phase(-0.2, -5).phase, 'markdown');
  near(bk.rotation(rows, 5), 1);
  const series = bk.dailySeries(rows, [{ date: 'd1', value: 1000 }, { date: 'd2', value: 500 }], 5);
  assert.equal(bk.streak(series, 0.05).accumulationDays, 0);
  assert.ok(bk.valueAnomaly([...Array(20).fill(100).map((x, i) => x + i), 1000], 20) > 3);
});

test('quant: momentum, RS, trend, multi-factor coverage, position size, event study', () => {
  const bars = makeBars(260, { drift: 0.003, seed: 5 });
  near(q.momentum(bars, 10), bars[259].close / bars[249].close - 1);
  const rising = Array.from({ length: 220 }, (_, i) => ({ close: 100 + i }));
  assert.equal(q.trend(rising).state, 'up');
  const r = q.multiFactorRank(['A', 'B', 'C'], { mom: { values: { A: 3, B: 2, C: 1 }, weight: 1 }, val: { values: { A: 1, B: null, C: 3 }, weight: 1, higherIsBetter: false } });
  assert.equal(r[0].symbol, 'A'); assert.equal(r.find((x) => x.symbol === 'B').coverage, 0.5);
  assert.equal(q.positionSize({ equity: 100e6, entry: 1000, stop: 950, riskPct: 0.01 }), 20000);
  const es = q.eventStudy({ A: bars }, [{ symbol: 'A', i: 100 }, { symbol: 'A', i: 150 }], { horizon: 5 });
  assert.equal(es.n, 2); assert.ok(es.baseN > 200);
});

test('backtest: next-open execution, fees, lots, no look-ahead', () => {
  const bars = { A: makeBars(200, { seed: 7, drift: 0.002 }), B: makeBars(200, { seed: 8, drift: -0.001 }), C: makeBars(200, { seed: 9 }) };
  const seen = [];
  const strat = (ctx) => { for (const s of ctx.symbols) { const h = ctx.history(s); seen.push(h[h.length - 1].date <= ctx.date); } return momentumStrategy({ lookback: 20, minValue: 0 })(ctx); };
  const r = runBacktest({ bars, strategy: strat, maxPositions: 2, rebalanceEvery: 10, initialCapital: 1e9 });
  assert.ok(seen.every(Boolean));
  for (const t of r.trades) {
    assert.ok(t.shares % 100 === 0);
    assert.ok(t.entryDate > '2024-01-01');
  }
  // Mutating future bars must not change decisions made before them
  const cut = bars.A[150].date;
  const r2 = runBacktest({ bars: { ...bars, A: bars.A.map((b, i) => (i > 150 ? { ...b, close: b.close * 3, open: b.open * 3, high: b.high * 3, low: b.low * 3 } : b)) }, strategy: momentumStrategy({ lookback: 20, minValue: 0 }), maxPositions: 2, rebalanceEvery: 10, initialCapital: 1e9 });
  const r1 = runBacktest({ bars, strategy: momentumStrategy({ lookback: 20, minValue: 0 }), maxPositions: 2, rebalanceEvery: 10, initialCapital: 1e9 });
  assert.deepEqual(r1.curve.filter((p) => p.date <= cut).map((p) => p.equity), r2.curve.filter((p) => p.date <= cut).map((p) => p.equity));
  // fee accounting: buy+sell same price loses exactly fees
  const flat = Array.from({ length: 30 }, (_, i) => ({ date: `2025-01-${String(i + 1).padStart(2, '0')}`, open: 1000, high: 1000, low: 1000, close: 1000, volume: 1e9 }));
  const once = runBacktest({ bars: { F: flat }, strategy: (ctx) => (ctx.index === 0 ? ['F'] : []), maxPositions: 1, rebalanceEvery: 5, slippageBps: 0, initialCapital: 1e8 });
  const t = once.trades[0];
  near(t.pnl, -t.shares * 1000 * (0.0015 + 0.0025), 1e-3);
});

test('backtest: ARA lock blocks buy, ARB lock blocks sell, delisting handled', () => {
  const d = (i) => `2025-02-${String(i + 1).padStart(2, '0')}`;
  const base = (i, px) => ({ date: d(i), open: px, high: px, low: px, close: px, volume: 1e9 });
  const locked = [base(0, 1000), { date: d(1), open: 1250, high: 1250, low: 1250, close: 1250, volume: 1e6 }, base(2, 1250), base(3, 1250)];
  const r = runBacktest({ bars: { L: locked }, strategy: (ctx) => (ctx.index === 0 ? ['L'] : ['L']), rebalanceEvery: 1, maxPositions: 1 });
  assert.ok(r.log.some((x) => x.msg.includes('ARA lock')));
  const dl = [base(0, 1000), base(1, 1000), base(2, 900)];
  const other = [0, 1, 2, 3, 4, 5].map((i) => base(i, 500));
  const r2 = runBacktest({ bars: { D: dl, O: other }, strategy: (ctx) => (ctx.index === 0 ? ['D'] : ['D']), rebalanceEvery: 1, maxPositions: 1 });
  assert.ok(r2.trades.some((t) => t.reason === 'delisted'));
});

test('backtest: stop-loss with gap fills at open; random baseline reproducible; walk-forward', () => {
  const d = (i) => `2025-03-${String(i + 1).padStart(2, '0')}`;
  const bars = [1000, 1000, 1000, 800, 800, 800].map((p, i) => ({ date: d(i), open: p, high: p, low: p, close: p, volume: 1e9 }));
  const r = runBacktest({ bars: { S: bars }, strategy: (ctx) => (ctx.index === 0 ? ['S'] : ['S']), rebalanceEvery: 100, maxPositions: 1, stopLossPct: 0.05, slippageBps: 0 });
  const t = r.trades.find((x) => x.reason === 'stop');
  assert.equal(t.exitPrice, 800); // gap below the 950 stop fills at the open (Mar-2025 ARB regime is symmetric 25%, so 800 is a legal print)
  const B = { A: makeBars(120, { seed: 1 }), B: makeBars(120, { seed: 2 }), C: makeBars(120, { seed: 3 }) };
  const x = runBacktest({ bars: B, strategy: randomStrategy({ seed: 7, minValue: 0 }), maxPositions: 1, rebalanceEvery: 10 });
  const y = runBacktest({ bars: B, strategy: randomStrategy({ seed: 7, minValue: 0 }), maxPositions: 1, rebalanceEvery: 10 });
  assert.deepEqual(x.curve.map((p) => p.equity), y.curve.map((p) => p.equity));
  const wf = walkForward({ bars: B, makeStrategy: (p) => momentumStrategy({ lookback: p.lb, minValue: 0 }), grid: [{ lb: 5 }, { lb: 10 }], trainSessions: 40, testSessions: 20, maxPositions: 1, rebalanceEvery: 5 });
  assert.equal(wf.windows.length, 4);
  assert.ok(wf.windows.every((w) => w.test[0] > w.train[1]));
});

test('metrics: drawdown, CAGR, win rate, profit factor', () => {
  const curve = [100, 120, 90, 110, 130].map((e, i) => ({ date: String(i), equity: e }));
  const m = performance(curve, [{ pnl: 10, returnPct: 0.1, holdingDays: 2 }, { pnl: -5, returnPct: -0.05, holdingDays: 4 }], { periodsPerYear: 4 });
  near(m.maxDrawdown, -0.25); near(m.totalReturn, 0.3); near(m.cagr, 0.3); near(m.winRate, 0.5); near(m.profitFactor, 2); near(m.avgHoldingDays, 3);
});

test('scoring: missing components forfeit weight; completeness; rating', () => {
  const full = score({ roe: 0.25, roa: 0.1, piotroski: 9, earningsGrowthYoY: 0.3, der: 0, pePremium: -0.5, pbvPremium: -0.5, trend: 'up', rsi: 55, momentum60: 0.3, foreignNet20Share: 0.2 });
  assert.equal(full.completeness, 1); assert.equal(full.rating, 'Baik');
  const partial = score({ roe: 0.25, trend: 'down' });
  assert.ok(partial.completeness < 0.3);
  assert.equal(partial.groups.fundamental, 100); // only ROE present; nothing imputed as zero
  assert.equal(score({}).overall, null);
});

test('call tracker: pending/expiry, fill at top of area, TP, BEP, SL', () => {
  const b = (d, o, h, l, c) => ({ date: d, open: o, high: h, low: l, close: c });
  const call = { issuedDate: '0', entryLow: 95, entryHigh: 100, stop: 90, targets: [110, 120] };
  assert.equal(evaluateCall(call, [b('1', 105, 106, 101, 105)]).status, 'pending');
  assert.equal(evaluateCall(call, Array.from({ length: 61 }, (_, i) => b(String(i + 1), 105, 106, 101, 105))).status, 'expired');
  const tp = evaluateCall(call, [b('1', 102, 103, 99, 101), b('2', 105, 112, 104, 111), b('3', 115, 121, 114, 120)]);
  assert.equal(tp.outcome, 'TP'); assert.equal(tp.entry, 100); near(tp.returnPct, 0.2);
  const bep = evaluateCall(call, [b('1', 102, 103, 99, 101), b('2', 105, 112, 104, 111), b('3', 105, 106, 98, 99)]);
  assert.equal(bep.outcome, 'BEP');
  const sl = evaluateCall(call, [b('1', 102, 103, 99, 101), b('2', 95, 96, 89, 90)]);
  assert.equal(sl.outcome, 'SL'); near(sl.returnPct, -0.1);
  const s = summarize([tp, bep, sl]); near(s.winOrProtectedRate, 2 / 3); near(s.strictWinRate, 1 / 3);
});

test('forensic: holder surge (BBCA observation), concentration, two-broker dominance', () => {
  const h = rf.holderSurgeOnDecline({ holdersStart: 365573, holdersEnd: 808353, priceStart: 100, priceEnd: 52.69 });
  near(h.ratio, 2.211, 0.001); assert.equal(h.flagged, true);
  const vals = [...Array(240).fill(1), ...Array(10).fill(100)];
  assert.ok(rf.valueConcentration(vals).share > 0.8);
  const d = rf.twoBrokerDominance([{ broker: 'BK', netValue: 50 }, { broker: 'IF', netValue: 30 }, { broker: 'X', netValue: 20 }, { broker: 'Y', netValue: -40 }]);
  near(d.share, 0.8); assert.deepEqual(d.brokers, ['BK', 'IF']);
  assert.deepEqual(rf.patternTally({ a: true, b: false, c: null }), { hits: 1, evaluated: 2 });
  near(rf.realFreeFloat({ publicPct: 0.169, unidentifiedPct: 0.081 }).estimate, 0.088);
});

test('ai tools: grounded outputs carry provenance; number verification', async () => {
  const bars = makeBars(260, { seed: 11 });
  const reports = [{ fiscalYear: 2024, quarter: 4, periodEnd: '2024-06-30', publishedAt: '2024-07-01', values: { netIncome: 100, equity: 1000, totalAssets: 5000, sharesOutstanding: 10, dividendsPaid: -20 } }];
  const tools = createTools({ getBars: async (s, { to, n }) => bars.filter((b) => b.date <= to).slice(-n), getReports: async () => reports, getSector: async () => 'other' });
  const r = await tools.get_financial_ratios.run({ symbol: 'X', asOf: '2024-09-01' });
  assert.equal(r.source.publishedAt, '2024-07-01'); near(r.value.eps, 10);
  const v = await tools.get_valuation.run({ symbol: 'X', asOf: '2024-09-01', growthPct: 10, discountPct: 11, terminalPct: 4 });
  assert.ok(v.value.value > 0);
  const chk = verifyNumbers([10, 123456], [r.value]);
  assert.equal(chk[0].grounded, true); assert.equal(chk[1].grounded, false);
});

test('price flow: BUMI 27 Nov 2026 trade-flow table (user-supplied screenshot) flags 138 as absorption', () => {
  const { analyzePriceFlow, levelsFromTrades } = require('../bandarmology/priceFlow');
  // [price, sFreq, sLot, bLot, bFreq]
  const raw = [[141, 408, 441938, 1761143, 2610], [140, 48, 15523, 2176507, 2883], [139, 539, 599301, 2391328, 3869], [138, 9688, 9524990, 4334604, 2412], [137, 242, 118884, 1734443, 1082], [136, 126, 43370, 3789413, 3628], [135, 669, 127484, 2568911, 2104], [134, 53, 32751, 1824955, 1940], [133, 746, 875449, 3937964, 5814], [132, 4360, 2893991, 1813464, 1813], [131, 1613, 833064, 0, 0]];
  const r = analyzePriceFlow(raw.map(([price, sFreq, sLot, bLot, bFreq]) => ({ price, sFreq, sLot, bLot, bFreq })));
  assert.equal(r.totals.sLot, 15506745); assert.equal(r.totals.bLot, 26332732); assert.equal(r.totals.tLot, 41839477); // matches table totals
  assert.equal(r.poc, 138);
  assert.deepEqual(r.absorption.map((x) => x.price), [138]);
  near(r.absorption[0].avgSellLotPerTrade, 983.2, 0.1);
  assert.ok(r.netAggression > 0);
  const lv = levelsFromTrades([{ price: 100, lot: 5, side: 'S' }, { price: 100, lot: 2, side: 'B' }, { price: 101, lot: 1, side: 'B' }]);
  assert.equal(lv.find((l) => l.price === 100).sLot, 5);
});
