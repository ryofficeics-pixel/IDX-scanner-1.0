'use strict';

// Point-in-time financial statement handling and ratio formulas (INDEPENDENT; formula
// definitions are standard. Where Vestora's exact variant is unknown it is noted in FORMULAS.md).
//
// Report contract:
//   { periodEnd:'2026-06-30', publishedAt:'2026-07-28', fiscalYear:2026, quarter:1..4,
//     cumulative:true|false,  // IDX interim P&L/cash flow are year-to-date by default
//     values:{ revenue, grossProfit, operatingIncome, netIncome, cfo, capex, interestExpense, ebitda,
//              totalAssets, currentAssets, currentLiabilities, totalLiabilities, totalDebt,
//              longTermDebt, equity, cash, sharesOutstanding, dividendsPaid } }
// Q4 == full year.

const FLOW = ['revenue', 'grossProfit', 'operatingIncome', 'netIncome', 'cfo', 'capex', 'interestExpense', 'ebitda', 'dividendsPaid'];
const ok = (x) => typeof x === 'number' && Number.isFinite(x);

/** Only reports already published on `asOf` (YYYY-MM-DD). Prevents look-ahead. [E-040] */
function availableAsOf(reports, asOf) {
  return reports.filter((r) => r.publishedAt && r.publishedAt <= asOf)
    .sort((a, b) => (a.periodEnd < b.periodEnd ? -1 : a.periodEnd > b.periodEnd ? 1 : a.publishedAt < b.publishedAt ? -1 : 1))
    // keep latest publication (restatement) per period that was public on asOf
    .reduce((acc, r) => { const i = acc.findIndex((x) => x.periodEnd === r.periodEnd); if (i >= 0) acc[i] = r; else acc.push(r); return acc; }, []);
}

const key = (r) => `${r.fiscalYear}Q${r.quarter}`;

/** Convert YTD-cumulative flow values to discrete-quarter values. */
function discreteQuarters(reports) {
  const byKey = new Map(reports.map((r) => [key(r), r]));
  return reports.map((r) => {
    if (!r.cumulative || r.quarter === 1) return { ...r, discrete: { ...r.values } };
    const prev = byKey.get(`${r.fiscalYear}Q${r.quarter - 1}`);
    const discrete = { ...r.values };
    for (const f of FLOW) {
      discrete[f] = prev && ok(r.values[f]) && ok(prev.values[f]) ? r.values[f] - prev.values[f] : null;
    }
    return { ...r, discrete };
  });
}

/**
 * Trailing-twelve-month flow values using: latest YTD + last full year - prior-year same YTD.
 * Falls back to the latest full year when the latest report is Q4. Returns null fields when a leg is missing.
 */
function ttm(reports) {
  if (!reports.length) return null;
  const last = reports[reports.length - 1];
  const find = (fy, q) => reports.find((r) => r.fiscalYear === fy && r.quarter === q);
  const ytd = (r) => (r.cumulative || r.quarter === 1 || r.quarter === 4 ? r.values : null);
  const out = { periodEnd: last.periodEnd, basis: last.quarter === 4 ? 'FY' : 'TTM' };
  if (last.quarter === 4) { for (const f of FLOW) out[f] = last.values[f] ?? null; return out; }
  const fy = find(last.fiscalYear - 1, 4);
  const prior = find(last.fiscalYear - 1, last.quarter);
  const cur = ytd(last);
  for (const f of FLOW) {
    const a = cur && cur[f], b = fy && fy.values[f], c = prior && ytd(prior) && ytd(prior)[f];
    out[f] = ok(a) && ok(b) && ok(c) ? a + b - c : null;
  }
  return out;
}

const div = (a, b) => (ok(a) && ok(b) && b !== 0 ? a / b : null);
const growth = (cur, prev) => (ok(cur) && ok(prev) && prev > 0 ? cur / prev - 1 : (ok(cur) && ok(prev) && prev < 0 ? (cur - prev) / Math.abs(prev) : null));

/**
 * Ratio set as of a date. sector: 'bank' disables DER/current-ratio (deposits are not debt) [E-012].
 * price: close on asOf (adjusted for corporate actions consistently with share count).
 */
function ratios(reports, asOf, { price, sector } = {}) {
  const avail = availableAsOf(reports, asOf);
  if (!avail.length) return null;
  const last = avail[avail.length - 1];
  const t = ttm(avail);
  const bs = last.values;
  const shares = bs.sharesOutstanding;
  const prevYearSame = avail.find((r) => r.fiscalYear === last.fiscalYear - 1 && r.quarter === last.quarter);
  const tPrev = prevYearSame ? ttm(avail.filter((r) => r.periodEnd <= prevYearSame.periodEnd)) : null;
  const isBank = sector === 'bank';
  const eps = div(t.netIncome, shares);
  const bvps = div(bs.equity, shares);
  const investedCapital = ok(bs.equity) && ok(bs.totalDebt) ? bs.equity + bs.totalDebt - (bs.cash || 0) : null;
  const nopat = ok(t.operatingIncome) ? t.operatingIncome * (1 - 0.22) : null; // 22% ID corporate tax (assumption)
  const capitalEmployed = ok(bs.totalAssets) && ok(bs.currentLiabilities) ? bs.totalAssets - bs.currentLiabilities : null;
  return {
    asOf, periodEnd: last.periodEnd, publishedAt: last.publishedAt, basis: t.basis,
    eps, bvps,
    dps: div(t.dividendsPaid != null ? Math.abs(t.dividendsPaid) : null, shares),
    pe: price > 0 && ok(eps) && eps !== 0 ? price / eps : null, // negative PE kept (loss-making), as Vestora displays it [E-016]
    pbv: price > 0 && bvps > 0 ? price / bvps : null,
    roe: div(t.netIncome, bs.equity > 0 ? bs.equity : null),
    roa: div(t.netIncome, bs.totalAssets),
    roic: div(nopat, investedCapital > 0 ? investedCapital : null),
    roce: div(t.operatingIncome, capitalEmployed > 0 ? capitalEmployed : null),
    grossMargin: div(t.grossProfit, t.revenue),
    operatingMargin: div(t.operatingIncome, t.revenue),
    netMargin: div(t.netIncome, t.revenue),
    der: isBank ? null : div(bs.totalDebt, bs.equity > 0 ? bs.equity : null),
    liabilitiesToEquity: isBank ? null : div(bs.totalLiabilities, bs.equity > 0 ? bs.equity : null),
    currentRatio: isBank ? null : div(bs.currentAssets, bs.currentLiabilities),
    interestCoverage: div(t.operatingIncome, t.interestExpense ? Math.abs(t.interestExpense) : null),
    fcf: ok(t.cfo) && ok(t.capex) ? t.cfo - Math.abs(t.capex) : null,
    cfoToNetIncome: div(t.cfo, t.netIncome > 0 ? t.netIncome : null),
    accrualRatio: ok(t.netIncome) && ok(t.cfo) ? div(t.netIncome - t.cfo, bs.totalAssets) : null,
    revenueGrowthYoY: tPrev ? growth(t.revenue, tPrev.revenue) : null,
    earningsGrowthYoY: tPrev ? growth(t.netIncome, tPrev.netIncome) : null,
  };
}

/**
 * Piotroski F-score (9 binary tests) comparing the latest fiscal year with the prior one,
 * using only reports published by asOf. Missing inputs -> test is null (not 0). [E-013]
 */
function piotroski(reports, asOf) {
  const avail = availableAsOf(reports, asOf).filter((r) => r.quarter === 4);
  if (avail.length < 2) return null;
  const [p, c] = avail.slice(-2).map((r) => r.values);
  const pp = avail.length >= 3 ? avail[avail.length - 3].values : null;
  const avgA = (a, b) => (ok(a) && ok(b) ? (a + b) / 2 : a);
  const roa = (x, begin) => div(x.netIncome, begin ?? x.totalAssets);
  const roaC = roa(c, p.totalAssets), roaP = roa(p, pp ? pp.totalAssets : p.totalAssets);
  const lev = (x, y) => div(x.longTermDebt, avgA(x.totalAssets, y && y.totalAssets));
  const cr = (x) => div(x.currentAssets, x.currentLiabilities);
  const gm = (x) => div(x.grossProfit, x.revenue);
  const at = (x, begin) => div(x.revenue, begin ?? x.totalAssets);
  const cmp = (a, b, f) => (a == null || b == null ? null : f(a, b));
  const tests = {
    roaPositive: roaC == null ? null : roaC > 0,
    cfoPositive: ok(c.cfo) ? c.cfo > 0 : null,
    roaImproving: cmp(roaC, roaP, (a, b) => a > b),
    cfoExceedsNetIncome: ok(c.cfo) && ok(c.netIncome) ? c.cfo > c.netIncome : null,
    leverageFalling: cmp(lev(c, p), lev(p, pp), (a, b) => a < b),
    currentRatioRising: cmp(cr(c), cr(p), (a, b) => a > b),
    noDilution: ok(c.sharesOutstanding) && ok(p.sharesOutstanding) ? c.sharesOutstanding <= p.sharesOutstanding : null,
    grossMarginRising: cmp(gm(c), gm(p), (a, b) => a > b),
    assetTurnoverRising: cmp(at(c, p.totalAssets), at(p, pp ? pp.totalAssets : p.totalAssets), (a, b) => a > b),
  };
  const vals = Object.values(tests).filter((v) => v !== null);
  return { score: vals.filter(Boolean).length, available: vals.length, tests };
}

module.exports = { FLOW, availableAsOf, discreteQuarters, ttm, ratios, piotroski, growth };
