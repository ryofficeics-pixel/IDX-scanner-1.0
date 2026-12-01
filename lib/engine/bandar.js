'use strict';

// Bandarmology tiers: the top N buyers' value minus the top N sellers' value as a share of
// value traded. Thresholds ported from fzn0x/idx (MIT, see THIRD_PARTY_NOTICES.md).
// Heuristic only; never feeds the core score or gates.

const TIERS = [1, 3, 5, 10];
const ACCUMULATION_PCT = 5;
const BIG_PCT = 15;
const FLAT_PCT = 2;

function signal(netPct) {
  if (netPct == null) return 'neutral';
  if (netPct >= BIG_PCT) return 'big_accumulation';
  if (netPct >= ACCUMULATION_PCT) return 'accumulation';
  if (netPct <= -BIG_PCT) return 'big_distribution';
  if (netPct <= -ACCUMULATION_PCT) return 'distribution';
  return 'neutral';
}

function phase(sig, changePct) {
  if (sig === 'neutral') return 'neutral';
  if (!Number.isFinite(changePct)) return null;
  if (sig.endsWith('accumulation')) return changePct > FLAT_PCT ? 'markup' : 'quiet_accumulation';
  return changePct < -FLAT_PCT ? 'markdown' : 'quiet_distribution';
}

function tier(summary, top) {
  const sum = (list) => list.slice(0, top).reduce((a, f) => a + (f.value || 0), 0);
  const buyValue = sum(summary.buyers);
  const sellValue = sum(summary.sellers);
  const netValue = buyValue - sellValue;
  const netPct = summary.totalValue > 0 ? (netValue / summary.totalValue) * 100 : null;
  return { top, buyValue, sellValue, netValue, netPct, signal: signal(netPct) };
}

/** Compact reading of one parsed broker summary; null when nothing traded. */
function analyze(summary, { top = 5, changePct = null } = {}) {
  if (!summary || summary.invalid || !(summary.totalValue > 0) || (!summary.buyers.length && !summary.sellers.length)) return null;
  const tiers = TIERS.map((n) => tier(summary, n));
  const head = tiers.find((t) => t.top === top) || tier(summary, top);
  return {
    top, signal: head.signal, netPct: head.netPct, netValue: head.netValue,
    phase: phase(head.signal, changePct),
    tiers: tiers.map(({ top: n, netPct, signal: s }) => ({ top: n, netPct, signal: s })),
    rounded: Boolean(summary.rounded),
  };
}

module.exports = { signal, phase, tier, analyze, TIERS, ACCUMULATION_PCT, BIG_PCT, FLAT_PCT };
