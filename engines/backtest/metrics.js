'use strict';

const { mean, stdev } = require('../core/stats');
const ok = (x) => typeof x === 'number' && Number.isFinite(x);

/**
 * Performance metrics from an equity curve [{date, equity}] and closed trades [{pnl, returnPct, holdingDays}].
 * Annualisation uses 242 IDX sessions/year (approximate count of IDX trading days; configurable).
 */
function performance(curve, trades = [], { periodsPerYear = 242, riskFreeAnnual = 0 } = {}) {
  if (!curve || curve.length < 2) return null;
  const eq = curve.map((p) => p.equity);
  const rets = eq.slice(1).map((v, i) => v / eq[i] - 1);
  const years = rets.length / periodsPerYear;
  const total = eq[eq.length - 1] / eq[0] - 1;
  const cagr = years > 0 && eq[eq.length - 1] > 0 ? (eq[eq.length - 1] / eq[0]) ** (1 / years) - 1 : null;
  let peak = eq[0], mdd = 0, ddStart = 0, longest = 0, cur = 0;
  for (let i = 0; i < eq.length; i++) {
    if (eq[i] >= peak) { peak = eq[i]; cur = 0; ddStart = i; } else { cur = i - ddStart; longest = Math.max(longest, cur); }
    mdd = Math.min(mdd, eq[i] / peak - 1);
  }
  const rf = riskFreeAnnual / periodsPerYear;
  const ex = rets.map((r) => r - rf);
  const sd = stdev(ex);
  const downside = Math.sqrt(ex.reduce((s, r) => s + Math.min(0, r) ** 2, 0) / ex.length);
  const wins = trades.filter((t) => t.pnl > 0), losses = trades.filter((t) => t.pnl <= 0);
  const grossWin = wins.reduce((s, t) => s + t.pnl, 0), grossLoss = -losses.reduce((s, t) => s + t.pnl, 0);
  return {
    totalReturn: total,
    cagr,
    maxDrawdown: mdd,
    longestDrawdownSessions: longest,
    volatility: sd != null ? sd * Math.sqrt(periodsPerYear) : null,
    sharpe: sd ? (mean(ex) / sd) * Math.sqrt(periodsPerYear) : null,
    sortino: downside ? (mean(ex) / downside) * Math.sqrt(periodsPerYear) : null,
    calmar: cagr != null && mdd < 0 ? cagr / -mdd : null,
    trades: trades.length,
    winRate: trades.length ? wins.length / trades.length : null,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : null),
    expectancy: trades.length ? mean(trades.map((t) => t.returnPct)) : null,
    avgWin: wins.length ? mean(wins.map((t) => t.returnPct)) : null,
    avgLoss: losses.length ? mean(losses.map((t) => t.returnPct)) : null,
    avgHoldingDays: trades.length ? mean(trades.map((t) => t.holdingDays)) : null,
  };
}

/** Beta/alpha versus a benchmark equity curve aligned by date. */
function versusBenchmark(curve, bench, periodsPerYear = 242) {
  const b = new Map(bench.map((p) => [p.date, p.equity]));
  const pairs = [];
  for (let i = 1; i < curve.length; i++) {
    const b0 = b.get(curve[i - 1].date), b1 = b.get(curve[i].date);
    if (ok(b0) && ok(b1) && b0 > 0) pairs.push([curve[i].equity / curve[i - 1].equity - 1, b1 / b0 - 1]);
  }
  if (pairs.length < 10) return null;
  const ms = mean(pairs.map((p) => p[0])), mb = mean(pairs.map((p) => p[1]));
  const cov = pairs.reduce((s, [x, y]) => s + (x - ms) * (y - mb), 0) / (pairs.length - 1);
  const vb = pairs.reduce((s, [, y]) => s + (y - mb) ** 2, 0) / (pairs.length - 1);
  const beta = vb ? cov / vb : null;
  return { beta, alphaAnnual: beta != null ? (ms - beta * mb) * periodsPerYear : null, n: pairs.length };
}

module.exports = { performance, versusBenchmark };
