'use strict';

// Opt-in (IPOT_FLOW_ENABLED=1) fallback that fills foreign flow for candidates the IDX
// summary did not cover, using the last COMPLETED session only. Bounded in count, concurrency
// and time; every failure degrades to "no flow" and never aborts a scan.

const ipot = require('./ipotProvider');
const { analyze } = require('../engine/bandar');
const { latestSession } = require('../market/holidays');
const { withTimeout } = require('../utils/async');

const DEFAULTS = { limit: 20, concurrency: 5, budgetMs: 9000 };

function enabled() {
  return process.env.IPOT_FLOW_ENABLED === '1';
}

async function collectIpotFlow(quotes, idxFlow, now = new Date(), options = {}) {
  const { limit, concurrency, budgetMs } = { ...DEFAULTS, ...options };
  const getSessionFlow = options.getSessionFlow || ipot.getSessionFlow;
  const date = latestSession(now);
  const deadline = Date.now() + budgetMs;
  const wanted = quotes
    .filter((q) => q && q.symbol && !String(q.symbol).startsWith('^') && idxFlow.get(q.symbol)?.netBuy == null)
    .sort((a, b) => (Number(b.volume) * Number(b.lastPrice) || 0) - (Number(a.volume) * Number(a.lastPrice) || 0))
    .slice(0, limit);
  const out = new Map();
  const errors = [];
  const note = (symbol, reason) => { if (errors.length < 5) errors.push(`${symbol}:${reason}`); };
  let next = 0;
  async function worker() {
    while (next < wanted.length && Date.now() < deadline) {
      const q = wanted[next++];
      try {
        // Bound every request by the remaining budget so the caller's outer timeout never
        // discards flows already collected.
        const remaining = deadline - Date.now();
        if (remaining < 500) break;
        const { flow, summary, foreign } = await withTimeout('IPOT_REQUEST', remaining,
          () => getSessionFlow(q.symbol, date, { timeoutMs:Math.min(6000, remaining), attempts:remaining > 4000 ? 2 : 1 }));
        if (!flow) {
          note(q.symbol, summary?.invalid ? 'INVALID_CODE' : !ipot.traded(summary || { buyers: [], sellers: [] }) ? 'NO_TRADES_PUBLISHED' : foreign && !ipot.traded(foreign) ? 'FOREIGN_PAGE_EMPTY' : 'NO_FLOW');
          continue;
        }
        out.set(q.symbol, {
          flow: {
            tradeDate: flow.tradeDate, foreignBuy: flow.foreignBuy, foreignSell: flow.foreignSell, netBuy: flow.netBuy,
            brokerBuy: null, brokerSell: null, freqBuy: null, freqSell: null, source: 'ipot', rounded: flow.rounded,
          },
          bandar: analyze(summary),
        });
      } catch (error) { note(q.symbol, String(error && error.message || error).slice(0, 60)); /* degrade: flow stays unavailable */ }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  return { flows: out, date, attempted: wanted.length, errors };
}

module.exports = { collectIpotFlow, enabled };
