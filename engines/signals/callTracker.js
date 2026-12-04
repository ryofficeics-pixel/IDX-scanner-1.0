'use strict';

// Lifecycle of a trade "call" evaluated on daily bars (INDEPENDENT reconstruction of the rules
// Vestora publishes for "Pilihan Vesta" [E-090]):
//  * a call is pending until price touches the buy area; the fill is the TOP of the area
//    (or the open if the session opens below it and fillAtOpenIfBelow is set)
//  * calls never filled expire after `expirySessions` (Vestora: 60 sessions)
//  * exits: stop loss, target (TP), break-even stop after TP1 is hit, optional trailing stop
//  * same-bar ambiguity resolves to the stop (conservative)

function evaluateCall(call, bars, opts = {}) {
  const { expirySessions = 60, trailingPct = null, moveStopToEntryAfterTp1 = true, fillAtOpenIfBelow = false } = opts;
  const { issuedDate, entryLow, entryHigh, stop, targets } = call; // targets ascending, e.g. [tp1, tp2]
  const start = bars.findIndex((b) => b.date > issuedDate);
  if (start < 0) return { status: 'pending', reason: 'no bars after issue' };
  let entry = null, entryIdx = null, curStop = stop, hit = 0, peak = null;
  for (let i = start; i < bars.length; i++) {
    const b = bars[i];
    if (entry == null) {
      if (i - start >= expirySessions) return { status: 'expired', sessions: i - start };
      if (b.low <= entryHigh) {
        entry = fillAtOpenIfBelow && b.open < entryHigh ? b.open : entryHigh;
        entryIdx = i; peak = b.high;
        if (b.low <= curStop) return { status: 'closed', outcome: 'SL', entry, exit: curStop, entryDate: b.date, exitDate: b.date, returnPct: curStop / entry - 1 };
      }
      continue;
    }
    // stop first
    if (b.low <= curStop) {
      const exit = Math.min(b.open, curStop);
      const outcome = hit === 0 ? 'SL' : curStop >= entry * 0.9999 && curStop <= entry * 1.0001 ? 'BEP' : curStop > entry ? 'TRAIL' : 'SL';
      return { status: 'closed', outcome, entry, exit, entryDate: bars[entryIdx].date, exitDate: b.date, returnPct: exit / entry - 1, targetsHit: hit };
    }
    while (hit < targets.length && b.high >= targets[hit]) {
      hit += 1;
      if (hit === 1 && moveStopToEntryAfterTp1) curStop = Math.max(curStop, entry);
    }
    if (hit === targets.length) {
      const exit = Math.max(b.open, targets[targets.length - 1]);
      return { status: 'closed', outcome: 'TP', entry, exit, entryDate: bars[entryIdx].date, exitDate: b.date, returnPct: exit / entry - 1, targetsHit: hit };
    }
    peak = Math.max(peak, b.high);
    if (trailingPct != null && hit > 0) curStop = Math.max(curStop, peak * (1 - trailingPct));
  }
  if (entry == null) return { status: 'pending', sessions: bars.length - start };
  const lastClose = bars[bars.length - 1].close;
  return { status: 'open', entry, entryDate: bars[entryIdx].date, markReturnPct: lastClose / entry - 1, targetsHit: hit, stop: curStop };
}

/** Aggregate outcomes the way Vestora reports them ("menang/terlindungi" = TP + TRAIL + BEP). */
function summarize(results) {
  const c = { TP: 0, TRAIL: 0, BEP: 0, SL: 0, open: 0, pending: 0, expired: 0 };
  for (const r of results) c[r.status === 'closed' ? r.outcome : r.status] += 1;
  const closed = c.TP + c.TRAIL + c.BEP + c.SL;
  return { ...c, closed, winOrProtectedRate: closed ? (c.TP + c.TRAIL + c.BEP) / closed : null, strictWinRate: closed ? (c.TP + c.TRAIL) / closed : null };
}

module.exports = { evaluateCall, summarize };
