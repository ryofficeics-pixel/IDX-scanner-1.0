'use strict';

// Event-driven daily portfolio backtester for IDX equities (INDEPENDENT).
// Bias controls (see backtest-engine/BIAS_PREVENTION.md):
//  * decisions use bars up to the decision close only; orders fill at the NEXT session open
//  * ARA/ARB locks block fills (point-in-time ARB regime), prices snap to the tick grid
//  * whole lots, buy/sell fees, slippage, participation cap on session volume
//  * universe(date) hook for point-in-time membership; delisted symbols stay in the data
//  * in-sample / out-of-sample split reported separately; walk-forward helper

const idx = require('../core/idx');
const { performance } = require('./metrics');
const { rng } = require('../core/stats');

const DEFAULTS = {
  initialCapital: 100_000_000,
  maxPositions: 5,
  rebalanceEvery: 20,
  fees: idx.DEFAULT_FEES,
  slippageBps: 10,
  maxParticipation: 0.1,
  stopLossPct: null,
  takeProfitPct: null,
  delistRecovery: 1, // fraction of last close recovered when a held symbol stops trading for good
};

function indexBars(bars) {
  const pos = {};
  for (const [s, list] of Object.entries(bars)) pos[s] = new Map(list.map((b, i) => [b.date, i]));
  return pos;
}

function runBacktest(opts) {
  const o = { ...DEFAULTS, ...opts };
  const { bars, strategy } = o;
  const pos = indexBars(bars);
  const calendar = o.calendar || [...new Set(Object.values(bars).flatMap((l) => l.map((b) => b.date)))].sort();
  const days = calendar.filter((d) => (!o.start || d >= o.start) && (!o.end || d <= o.end));
  const lastDate = Object.fromEntries(Object.entries(bars).map(([s, l]) => [s, l.length ? l[l.length - 1].date : null]));

  let cash = o.initialCapital;
  const holdings = new Map(); // sym -> {shares, entryPrice, entryDate, entryIdx, cost}
  const trades = [], curve = [], log = [];
  let pending = null; // targets decided at previous close

  const barOn = (s, d) => { const i = pos[s] && pos[s].get(d); return i == null ? null : bars[s][i]; };
  const prevBar = (s, d) => { const i = pos[s] && pos[s].get(d); return i ? bars[s][i - 1] : null; };
  const lastClose = (s, d) => { // most recent close on or before d
    const list = bars[s]; let lo = 0, hi = list.length - 1, ans = null;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (list[m].date <= d) { ans = list[m]; lo = m + 1; } else hi = m - 1; }
    return ans ? ans.close : null;
  };
  const history = (s, d, n) => { const i = pos[s] && pos[s].get(d); if (i == null) return null; return bars[s].slice(n ? Math.max(0, i - n + 1) : 0, i + 1); };

  function sell(s, d, price, reason, di) {
    const h = holdings.get(s);
    const gross = h.shares * price, fee = gross * o.fees.sell;
    cash += gross - fee;
    const pnl = gross - fee - h.cost;
    trades.push({ symbol: s, entryDate: h.entryDate, exitDate: d, entryPrice: h.entryPrice, exitPrice: price, shares: h.shares, pnl, returnPct: pnl / h.cost, holdingDays: di - h.entryIdx, reason });
    holdings.delete(s);
  }

  function tryExit(s, d, di, reason, refPrice) {
    const b = barOn(s, d), pb = prevBar(s, d);
    if (!b || !pb) return false;
    const lim = idx.priceLimits(pb.close, { date: d });
    if (b.high <= lim.arb) { log.push({ d, s, msg: 'sell blocked: ARB lock' }); return false; }
    let px = refPrice ?? b.open * (1 - o.slippageBps / 1e4);
    px = Math.max(lim.arb, Math.min(b.high, idx.roundToTick(px, 'down')));
    const maxShares = Math.floor((b.volume * o.maxParticipation) / idx.LOT) * idx.LOT;
    if (maxShares < holdings.get(s).shares) { log.push({ d, s, msg: 'partial liquidity: full exit assumed next day' }); if (reason === 'rebalance') return false; }
    sell(s, d, px, reason, di);
    return true;
  }

  function tryEnter(s, d, di, budget) {
    const b = barOn(s, d), pb = prevBar(s, d);
    if (!b || !pb || holdings.has(s)) return;
    const lim = idx.priceLimits(pb.close, { date: d });
    if (b.low >= lim.ara) { log.push({ d, s, msg: 'buy blocked: ARA lock' }); return; }
    const px = Math.min(lim.ara, idx.roundToTick(b.open * (1 + o.slippageBps / 1e4), 'up'));
    let shares = Math.floor(budget / (px * (1 + o.fees.buy)) / idx.LOT) * idx.LOT;
    shares = Math.min(shares, Math.floor((b.volume * o.maxParticipation) / idx.LOT) * idx.LOT);
    if (shares <= 0) return;
    const cost = shares * px * (1 + o.fees.buy);
    if (cost > cash) return;
    cash -= cost;
    holdings.set(s, { shares, entryPrice: px, entryDate: d, entryIdx: di, cost });
  }

  for (let di = 0; di < days.length; di++) {
    const d = days[di];
    // 1) forced exits for symbols that stopped trading permanently
    for (const s of [...holdings.keys()]) {
      if (lastDate[s] && lastDate[s] < d) {
        const h = holdings.get(s), px = lastClose(s, d) * o.delistRecovery;
        const gross = h.shares * px;
        cash += gross;
        trades.push({ symbol: s, entryDate: h.entryDate, exitDate: d, entryPrice: h.entryPrice, exitPrice: px, shares: h.shares, pnl: gross - h.cost, returnPct: (gross - h.cost) / h.cost, holdingDays: di - h.entryIdx, reason: 'delisted' });
        holdings.delete(s);
      }
    }
    // 2) execute orders decided at the previous close, at today's open
    if (pending) {
      for (const s of [...holdings.keys()]) if (!pending.includes(s)) tryExit(s, d, di, 'rebalance');
      const room = o.maxPositions - holdings.size;
      const buys = pending.filter((s) => !holdings.has(s)).slice(0, Math.max(0, room));
      const equityNow = cash + [...holdings].reduce((a, [s, h]) => a + h.shares * (lastClose(s, d) || 0), 0);
      const slot = equityNow / o.maxPositions;
      for (const s of buys) tryEnter(s, d, di, Math.min(slot, cash));
      pending = null;
    }
    // 3) intraday stop-loss / take-profit on daily bars (stop assumed first when both touched)
    for (const s of [...holdings.keys()]) {
      const h = holdings.get(s), b = barOn(s, d);
      if (!b || h.entryIdx === di) continue;
      if (o.stopLossPct != null) {
        const stop = h.entryPrice * (1 - o.stopLossPct);
        if (b.low <= stop && tryExit(s, d, di, 'stop', Math.min(b.open, stop))) continue;
      }
      if (o.takeProfitPct != null) {
        const tp = h.entryPrice * (1 + o.takeProfitPct);
        if (b.high >= tp) tryExit(s, d, di, 'target', Math.max(b.open, tp));
      }
    }
    // 4) mark to market
    const equity = cash + [...holdings].reduce((a, [s, h]) => a + h.shares * (lastClose(s, d) || 0), 0);
    curve.push({ date: d, equity, cash, positions: holdings.size });
    // 5) decide at today's close for tomorrow's open
    if (di % o.rebalanceEvery === 0 && di < days.length - 1) {
      const universe = o.universe ? o.universe(d) : Object.keys(bars);
      const avail = [...universe].filter((s) => barOn(s, d));
      const ctx = { date: d, index: di, symbols: avail, history: (s, n) => history(s, d, n), holdings: new Map(holdings) };
      pending = (strategy(ctx) || []).slice(0, o.maxPositions);
    }
  }
  const split = o.oosStart ? {
    inSample: performance(curve.filter((p) => p.date < o.oosStart), trades.filter((t) => t.exitDate < o.oosStart)),
    outOfSample: performance(curve.filter((p) => p.date >= o.oosStart), trades.filter((t) => t.entryDate >= o.oosStart)),
  } : null;
  return { curve, trades, log, metrics: performance(curve, trades), split };
}

/** Momentum top-N strategy (mirrors the rule offered by Vestora's backtest lab [E-070]). */
function momentumStrategy({ lookback = 60, minValue = 1e9 } = {}) {
  return (ctx) => ctx.symbols.map((s) => {
    const h = ctx.history(s, lookback + 21);
    if (!h || h.length < lookback + 1) return null;
    const avgValue = h.slice(-20).reduce((a, b) => a + (b.value ?? b.close * b.volume), 0) / 20;
    if (avgValue < minValue) return null;
    return { s, r: h[h.length - 1].close / h[h.length - 1 - lookback].close - 1 };
  }).filter(Boolean).sort((a, b) => b.r - a.r).map((x) => x.s);
}

/** Random-selection control with a fixed seed (Vestora offers the same comparison [E-070]). */
function randomStrategy({ seed = 42, minValue = 1e9 } = {}) {
  const rand = rng(seed);
  return (ctx) => {
    const eligible = ctx.symbols.filter((s) => {
      const h = ctx.history(s, 20);
      return h && h.length === 20 && h.reduce((a, b) => a + (b.value ?? b.close * b.volume), 0) / 20 >= minValue;
    });
    for (let i = eligible.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [eligible[i], eligible[j]] = [eligible[j], eligible[i]]; }
    return eligible;
  };
}

/**
 * Walk-forward: for each window choose the params maximising `objective` on the training slice,
 * then run them on the following test slice. Only test-slice results are aggregated.
 */
function walkForward({ bars, calendar, makeStrategy, grid, trainSessions, testSessions, objective = (m) => (m ? m.sharpe ?? -Infinity : -Infinity), ...rest }) {
  const cal = calendar || [...new Set(Object.values(bars).flatMap((l) => l.map((b) => b.date)))].sort();
  const windows = [];
  for (let s = 0; s + trainSessions + testSessions <= cal.length; s += testSessions) {
    const tr = [cal[s], cal[s + trainSessions - 1]], te = [cal[s + trainSessions], cal[s + trainSessions + testSessions - 1]];
    let best = null;
    for (const p of grid) {
      const r = runBacktest({ ...rest, bars, calendar: cal, strategy: makeStrategy(p), start: tr[0], end: tr[1] });
      const score = objective(r.metrics);
      if (!best || score > best.score) best = { params: p, score };
    }
    const test = runBacktest({ ...rest, bars, calendar: cal, strategy: makeStrategy(best.params), start: te[0], end: te[1] });
    windows.push({ train: tr, test: te, params: best.params, trainScore: best.score, testMetrics: test.metrics, curve: test.curve, trades: test.trades });
  }
  // chain test curves into one compounded curve
  const chained = []; let scale = 1;
  for (const w of windows) {
    const base = w.curve[0].equity;
    for (const p of w.curve) chained.push({ date: p.date, equity: (p.equity / base) * scale });
    scale = chained[chained.length - 1].equity;
  }
  return { windows, metrics: performance(chained, windows.flatMap((w) => w.trades)), curve: chained };
}

module.exports = { runBacktest, momentumStrategy, randomStrategy, walkForward, DEFAULTS };
