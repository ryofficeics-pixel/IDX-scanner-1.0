'use strict';

// Trade flow by price level ("bid-offer reading", INDEPENDENT; source idea: user-supplied example of
// BUMI 27 Nov 2026 trade-flow table, see EVIDENCE_LOG E-140). Per price level:
//   sLot/sFreq = seller-initiated lots/trades (aggressive sell hitting the bid, "HAKI")
//   bLot/bFreq = buyer-initiated lots/trades (aggressive buy lifting the offer, "HAKA")
// Absorption: an unusually large seller-initiated volume traded AT one price without the price
// breaking lower means a passive buyer kept refilling the bid there. Mirror case = supply wall.
// Anecdotal pattern: its predictive value must be checked with quant.eventStudy before use.

const { median } = require('../core/stats');

/** Build levels from individual trades [{price, lot, side:'B'|'S'}] (e.g. running-trade feed). */
function levelsFromTrades(trades) {
  const m = new Map();
  for (const t of trades) {
    const l = m.get(t.price) || { price: t.price, sFreq: 0, sLot: 0, bFreq: 0, bLot: 0 };
    if (t.side === 'S') { l.sFreq++; l.sLot += t.lot; } else if (t.side === 'B') { l.bFreq++; l.bLot += t.lot; }
    m.set(t.price, l);
  }
  return [...m.values()].sort((a, b) => b.price - a.price);
}

function analyzePriceFlow(levels, { minMultiple = 3, minShare = 0.2 } = {}) {
  const rows = levels.map((l) => ({ ...l, tLot: (l.sLot || 0) + (l.bLot || 0) }));
  const totS = rows.reduce((s, r) => s + (r.sLot || 0), 0);
  const totB = rows.reduce((s, r) => s + (r.bLot || 0), 0);
  const tot = totS + totB;
  if (!(tot > 0)) return null;
  const medS = median(rows.map((r) => r.sLot || 0));
  const medB = median(rows.map((r) => r.bLot || 0));
  const medT = median(rows.map((r) => r.tLot));
  const poc = rows.reduce((a, r) => (r.tLot > a.tLot ? r : a));
  const enrich = (r) => ({
    price: r.price,
    sLot: r.sLot || 0, bLot: r.bLot || 0, tLot: r.tLot,
    avgSellLotPerTrade: r.sFreq ? r.sLot / r.sFreq : null,
    avgBuyLotPerTrade: r.bFreq ? r.bLot / r.bFreq : null,
    sMultiple: medS > 0 ? (r.sLot || 0) / medS : null,
    bMultiple: medB > 0 ? (r.bLot || 0) / medB : null,
    tMultiple: medT > 0 ? r.tLot / medT : null,
    sShareOfAllSells: totS > 0 ? (r.sLot || 0) / totS : null,
    bShareOfAllBuys: totB > 0 ? (r.bLot || 0) / totB : null,
  });
  const all = rows.map(enrich);
  const absorption = all.filter((r) => r.sMultiple >= minMultiple && r.sShareOfAllSells >= minShare).sort((a, b) => b.sLot - a.sLot);
  const supplyWall = all.filter((r) => r.bMultiple >= minMultiple && r.bShareOfAllBuys >= minShare).sort((a, b) => b.bLot - a.bLot);
  const vwap = rows.reduce((s, r) => s + r.price * r.tLot, 0) / tot;
  return {
    totals: { sLot: totS, bLot: totB, tLot: tot },
    // + = buyers more aggressive ("Net Acc"), − = sellers more aggressive ("Net Dist")
    netAggression: (totB - totS) / tot,
    vwap, poc: poc.price,
    absorption, supplyWall, levels: all,
  };
}

/** Did the absorbed level hold? close >= level and low not more than `tolTicks` below it afterwards. */
function levelHeld(level, laterBars, tick = 1, tolTicks = 1) {
  if (!laterBars.length) return null;
  return laterBars.every((b) => b.close >= level) && Math.min(...laterBars.map((b) => b.low)) >= level - tolTicks * tick;
}

module.exports = { levelsFromTrades, analyzePriceFlow, levelHeld };
