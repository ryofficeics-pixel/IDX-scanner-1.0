'use strict';

// Per-share intrinsic value methods.
// V-01..V-05 reproduce Vestora's public, client-side "Valuasi wajar" calculator
// (VERIFIED by controlled black-box experiments, EVIDENCE_LOG E-020..E-025).
// V-06+ are INDEPENDENT implementations.

const pct = (x) => x / 100;
const ok = (x) => typeof x === 'number' && Number.isFinite(x);

/** V-01 Graham Number: sqrt(22.5 * EPS * BVPS). Invalid unless EPS>0 and BVPS>0. */
function graham({ eps, bvps }) {
  if (!(eps > 0 && bvps > 0)) return null;
  return Math.sqrt(22.5 * eps * bvps);
}

/**
 * V-02 Two-stage DCF on EPS (EPS as owner-earnings proxy).
 * value = haircut * [ Σ_{t=1..n} EPS(1+g)^t/(1+r)^t + EPS(1+g)^n(1+gT)/(r-gT)/(1+r)^n ]
 * Observed default haircut = 0.85, n = 5. Invalid unless EPS>0 and r>gT.
 */
function dcfTwoStage({ eps, growthPct, discountPct, terminalPct, years = 5, haircut = 0.85 }) {
  const g = pct(growthPct), r = pct(discountPct), gt = pct(terminalPct);
  if (!(eps > 0) || !(r > gt)) return null;
  let pv = 0;
  for (let t = 1; t <= years; t++) pv += (eps * (1 + g) ** t) / (1 + r) ** t;
  const tv = (eps * (1 + g) ** years * (1 + gt)) / (r - gt);
  return haircut * (pv + tv / (1 + r) ** years);
}

/**
 * V-03 Peter Lynch fair PE: fairPE = clamp(g% + dividendYield%, 8, 25); value = EPS * fairPE.
 * Dividend yield = DPS/price*100 (0 when price<=0). Invalid unless EPS>0.
 */
function lynch({ eps, growthPct, dps = 0, price, minPE = 8, maxPE = 25 }) {
  if (!(eps > 0)) return null;
  const dy = price > 0 ? (dps / price) * 100 : 0;
  const fairPE = Math.min(maxPE, Math.max(minPE, growthPct + dy));
  return eps * fairPE;
}

/**
 * V-04 Gordon DDM with dampened growth: gD = min(g/2, 6%); value = DPS(1+gD)/(r-gD).
 * Terminal growth input is ignored. Invalid unless DPS>0 and r>gD.
 */
function gordon({ dps, growthPct, discountPct, capPct = 6, damp = 0.5 }) {
  const r = pct(discountPct);
  const gD = Math.min(pct(growthPct) * damp, pct(capPct));
  if (!(dps > 0) || !(r > gD)) return null;
  return (dps * (1 + gD)) / (r - gD);
}

const DEFAULT_WEIGHTS = Object.freeze({ graham: 25, dcf: 35, lynch: 20, gordon: 20 });

/**
 * V-05 Weighted blend; invalid methods are excluded and the remaining weights renormalised
 * (not counted as zero). Margin of safety = 1 - price/value.
 * roundMethods: each method value is rounded to whole Rp before weighting (observed, E-024).
 */
function blend(inputs, weights = DEFAULT_WEIGHTS, { roundMethods = true } = {}) {
  const methods = {
    graham: graham(inputs),
    dcf: dcfTwoStage(inputs),
    lynch: lynch(inputs),
    gordon: gordon(inputs),
  };
  let wsum = 0, vsum = 0, used = 0;
  for (const [k, v] of Object.entries(methods)) {
    if (ok(v) && weights[k] > 0) { wsum += weights[k]; vsum += (roundMethods ? Math.round(v) : v) * weights[k]; used += 1; }
  }
  const value = wsum ? vsum / wsum : null;
  const price = inputs.price;
  return {
    methods,
    used,
    value,
    marginOfSafety: value && price > 0 ? 1 - price / value : null,
    upside: value && price > 0 ? value / price - 1 : null,
  };
}

/** DCF sensitivity grid (rows: discount %, cols: growth %). */
function dcfSensitivity(inputs, discounts = [9, 10, 11, 12, 13], growths = [6, 8, 10, 12, 14]) {
  return discounts.map((r) => growths.map((g) => dcfTwoStage({ ...inputs, discountPct: r, growthPct: g })));
}

/** V-06 INDEPENDENT: bull/base/bear scenario wrapper around blend(). */
function scenarios(base, { growthShift = 4, discountShift = 1 } = {}) {
  return {
    bear: blend({ ...base, growthPct: base.growthPct - growthShift, discountPct: base.discountPct + discountShift }),
    base: blend(base),
    bull: blend({ ...base, growthPct: base.growthPct + growthShift, discountPct: base.discountPct - discountShift }),
  };
}

/**
 * V-07 INDEPENDENT FCFF DCF (enterprise -> equity per share).
 * fcff: base-year free cash flow to firm (Rp). netDebt: debt - cash (Rp). shares: outstanding.
 */
function dcfFcff({ fcff, growthPct, waccPct, terminalPct, years = 5, netDebt = 0, shares }) {
  const g = pct(growthPct), r = pct(waccPct), gt = pct(terminalPct);
  if (!(fcff > 0) || !(r > gt) || !(shares > 0)) return null;
  let pv = 0;
  for (let t = 1; t <= years; t++) pv += (fcff * (1 + g) ** t) / (1 + r) ** t;
  const tv = (fcff * (1 + g) ** years * (1 + gt)) / (r - gt);
  const ev = pv + tv / (1 + r) ** years;
  return { enterpriseValue: ev, equityValue: ev - netDebt, perShare: (ev - netDebt) / shares, terminalShare: tv / (1 + r) ** years / ev };
}

/**
 * V-08 INDEPENDENT sector-relative fair value: EPS x sector median PE and/or BVPS x sector median PBV.
 * Vestora shows "Metode: per_sektor + pbv_sektor" but its combination rule is UNKNOWN (U-01);
 * this uses a plain mean of the available legs and says which were used.
 */
function sectorRelative({ eps, bvps, sectorPE, sectorPBV }) {
  const legs = {};
  if (eps > 0 && sectorPE > 0) legs.per_sektor = eps * sectorPE;
  if (bvps > 0 && sectorPBV > 0) legs.pbv_sektor = bvps * sectorPBV;
  const vals = Object.values(legs);
  return { legs, methods: Object.keys(legs), value: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null };
}

/** Earnings yield, FCF yield, EV multiples. Return null when the denominator is not positive. */
function multiples({ price, eps, bvps, dps, shares, netDebt = 0, ebitda, sales, fcf }) {
  const mcap = price > 0 && shares > 0 ? price * shares : null;
  const ev = mcap != null ? mcap + netDebt : null;
  const d = (a, b) => (ok(a) && ok(b) && b > 0 ? a / b : null);
  return {
    pe: d(price, eps), pbv: d(price, bvps), earningsYield: d(eps, price), dividendYield: d(dps, price),
    marketCap: mcap, ev, evEbitda: d(ev, ebitda), evSales: d(ev, sales), fcfYield: d(fcf, mcap),
  };
}

module.exports = { graham, dcfTwoStage, lynch, gordon, blend, dcfSensitivity, scenarios, dcfFcff, sectorRelative, multiples, DEFAULT_WEIGHTS };
