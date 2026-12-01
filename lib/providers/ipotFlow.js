'use strict';

// Opt-in (IPOT_FLOW_ENABLED=1) fallback that fills foreign flow for candidates the IDX
// summary did not cover, using the last COMPLETED session only. Bounded in count, concurrency
// and time; every failure degrades to "no flow" and never aborts a scan.

const ipot = require('./ipotProvider');
const { analyze } = require('../engine/bandar');
const { latestSession } = require('../market/holidays');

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
  let next = 0;
  async function worker() {
    while (next < wanted.length && Date.now() < deadline) {
      const q = wanted[next++];
      try {
        const { flow, summary } = await getSessionFlow(q.symbol, date);
        if (!flow) continue;
        out.set(q.symbol, {
          flow: {
            tradeDate: flow.tradeDate, foreignBuy: flow.foreignBuy, foreignSell: flow.foreignSell, netBuy: flow.netBuy,
            brokerBuy: null, brokerSell: null, freqBuy: null, freqSell: null, source: 'ipot', rounded: flow.rounded,
          },
          bandar: analyze(summary),
        });
      } catch (_) { /* degrade silently: flow stays unavailable for this symbol */ }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  return { flows: out, date, attempted: wanted.length };
}

module.exports = { collectIpotFlow, enabled };
