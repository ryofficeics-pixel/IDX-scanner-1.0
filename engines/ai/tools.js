'use strict';

// Deterministic tool layer for a grounded research assistant (INDEPENDENT architecture; Vestora's
// public material says Vesta AI calls read tools such as get_fundamentals / get_stock_price /
// get_financial_ratios before answering [E-110]). The LLM never computes numbers: it calls these
// tools, and every numeric field returned carries provenance so answers can cite and be re-checked.
//
// A data adapter must implement: getBars(symbol, {to, n}), getReports(symbol), getSector(symbol).

const st = require('../fundamental/statements');
const val = require('../valuation/intrinsic');
const ind = require('../technical/indicators');

function withProvenance(value, source) { return { value, source }; }

function createTools(adapter) {
  const tools = {
    get_stock_price: {
      description: 'Last close and OHLCV for a symbol on or before a date.',
      params: { symbol: 'string', asOf: 'YYYY-MM-DD' },
      run: async ({ symbol, asOf }) => {
        const bars = await adapter.getBars(symbol, { to: asOf, n: 1 });
        const b = bars[bars.length - 1];
        return b ? withProvenance(b, { dataset: 'daily_bars', symbol, date: b.date }) : null;
      },
    },
    get_financial_ratios: {
      description: 'Point-in-time ratios from reports published on or before asOf.',
      params: { symbol: 'string', asOf: 'YYYY-MM-DD' },
      run: async ({ symbol, asOf }) => {
        const [bars, reports, sector] = await Promise.all([adapter.getBars(symbol, { to: asOf, n: 1 }), adapter.getReports(symbol), adapter.getSector(symbol)]);
        const price = bars.length ? bars[bars.length - 1].close : null;
        const r = st.ratios(reports, asOf, { price, sector });
        return r ? withProvenance(r, { dataset: 'financial_reports', symbol, periodEnd: r.periodEnd, publishedAt: r.publishedAt, priceDate: bars.length ? bars[bars.length - 1].date : null }) : null;
      },
    },
    get_valuation: {
      description: 'Blended intrinsic value with explicit assumptions.',
      params: { symbol: 'string', asOf: 'YYYY-MM-DD', growthPct: 'number', discountPct: 'number', terminalPct: 'number' },
      run: async (p) => {
        const r = await tools.get_financial_ratios.run(p);
        if (!r) return null;
        const bars = await adapter.getBars(p.symbol, { to: p.asOf, n: 1 });
        const inputs = { price: bars[bars.length - 1].close, eps: r.value.eps, bvps: r.value.bvps, dps: r.value.dps || 0, growthPct: p.growthPct, discountPct: p.discountPct, terminalPct: p.terminalPct };
        return withProvenance({ inputs, ...val.blend(inputs) }, { ...r.source, assumptions: 'user-supplied', model: 'valuation/intrinsic.blend' });
      },
    },
    get_technicals: {
      description: 'RSI14, MA20/50, 52-week range position.',
      params: { symbol: 'string', asOf: 'YYYY-MM-DD' },
      run: async ({ symbol, asOf }) => {
        const bars = await adapter.getBars(symbol, { to: asOf, n: 260 });
        if (bars.length < 51) return null;
        const c = bars.map((b) => b.close);
        return withProvenance({ rsi14: ind.rsi(c, 14).pop(), ma20: ind.sma(c, 20).pop(), ma50: ind.sma(c, 50).pop(), range52w: ind.rangePosition(bars) }, { dataset: 'daily_bars', symbol, from: bars[0].date, to: bars[bars.length - 1].date });
      },
    },
  };
  return tools;
}

/** Verify that every number quoted in an answer appears in some tool output (within tolerance). */
function verifyNumbers(answerNumbers, toolOutputs, relTol = 0.005) {
  const pool = [];
  const walk = (x) => { if (typeof x === 'number' && Number.isFinite(x)) pool.push(x); else if (x && typeof x === 'object') Object.values(x).forEach(walk); };
  toolOutputs.forEach(walk);
  return answerNumbers.map((n) => ({ n, grounded: pool.some((p) => Math.abs(p - n) <= Math.abs(p) * relTol + 1e-9) }));
}

module.exports = { createTools, verifyNumbers };
