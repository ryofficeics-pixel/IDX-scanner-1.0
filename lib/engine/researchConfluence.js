'use strict';

// Research confluence layer: re-uses the independent engines in /engines (Vestora research,
// VESTORA-ENGINE-RESEARCH/) to (1) score daily-chart confluence, (2) build a tick-correct trade plan
// from support/resistance + ATR, and (3) adjust STRONG_BUY decisions. Pure function, no I/O.
// Thresholds are validated by scripts/validateConfluence.js (see CONFLUENCE_VALIDATION.md).

const idx = require('../../engines/core/idx');
const ind = require('../../engines/technical/indicators');
const q = require('../../engines/quant/strategies');

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };

const CONFIG = Object.freeze({
  minAvgValue: 1e9, // Rp 1 B/day, same liquidity floor Vestora uses for its signal tabs
  gradeA: 70,
  gradeB: 55,
  minRewardRisk: 1.5,
  upgradeRewardRisk: 2,
});

function clean(daily) {
  return (daily || []).map((c) => ({
    date: c.date || (c.timestamp ? String(c.timestamp).slice(0, 10) : null),
    open: num(c.open), high: num(c.high), low: num(c.low), close: num(c.close), volume: num(c.volume) || 0,
  })).filter((c) => c.open > 0 && c.high > 0 && c.low > 0 && c.close > 0);
}

/** Tick-correct plan: stop under nearest support (or 1.5 ATR), TP1 at nearest resistance (or 2R), TP2 = 3R. */
function tradePlan(bars, price, atrNow, lvls) {
  if (!(price > 0) || !(atrNow > 0)) return null;
  const supports = lvls.filter((l) => l.price < price - 0.3 * atrNow).sort((a, b) => b.price - a.price);
  const resist = lvls.filter((l) => l.price > price + 0.5 * atrNow).sort((a, b) => a.price - b.price);
  let stop = supports.length && price - supports[0].price <= 2.5 * atrNow ? supports[0].price - 0.2 * atrNow : price - 1.5 * atrNow;
  stop = idx.roundToTick(Math.max(stop, price * 0.85), 'down');
  const entry = idx.roundToTick(price, 'nearest');
  const risk = entry - stop;
  if (!(risk > 0)) return null;
  const tp1Raw = resist.length ? resist[0].price : entry + 2 * risk;
  const tp1 = idx.roundToTick(Math.max(tp1Raw, entry + risk), 'down');
  const tp2 = idx.roundToTick(Math.max(entry + 3 * risk, tp1 + risk), 'down');
  return {
    entry, entryLow: idx.roundToTick(entry - 0.25 * atrNow, 'down'), entryHigh: entry,
    stop, tp1, tp2,
    rewardRisk: (tp1 - entry) / risk,
    resistanceAhead: resist.length ? resist[0].price : null,
    supportBelow: supports.length ? supports[0].price : null,
    breakEven: idx.breakEven(entry).price,
  };
}

/**
 * Daily-chart confluence as of the last completed bar.
 * opts.bandar: lib/engine/bandar analyze() output; opts.foreignNetShare: net foreign / traded value.
 */
function researchConfluence(daily, ihsgDaily = [], opts = {}) {
  const bars = clean(daily);
  if (bars.length < 120) return { available: false, reason: 'history < 120 sessions' };
  const closes = bars.map((b) => b.close);
  const last = bars[bars.length - 1];
  const price = num(opts.price) || last.close;
  const atrNow = ind.atr(bars, 14).at(-1);
  const ma50 = ind.sma(closes, 50).at(-1);
  const ma200 = bars.length >= 200 ? ind.sma(closes, 200).at(-1) : null;
  const rsiSeries = ind.rsi(closes, 14);
  const rsi = rsiSeries.at(-1);
  const avgValue = bars.slice(-20).reduce((s, b) => s + b.close * b.volume, 0) / 20;
  const bo = q.breakoutSignal(bars, 60, 1.5);
  const ihsg = clean(ihsgDaily);
  const rs = ihsg.length > 61 ? q.relativeStrength(bars, ihsg, 60) : null;
  const mom = q.momentum(bars, 60);
  const vc = q.volatilityContraction(bars.slice(0, -1), 14, 120); // contraction BEFORE today's bar
  const range = ind.rangePosition(bars, 250);
  const div = ind.divergence(bars.slice(-90), rsiSeries.slice(-90), { k: 3 });
  const lvls = ind.levels(bars, { lookback: 260 });
  const plan = tradePlan(bars, price, atrNow, lvls);
  const limits = opts.previousClose > 0 ? idx.priceLimits(opts.previousClose, { date: opts.date }) : null;

  // Weights chosen on the development period only (< 2025-01-01); see CONFLUENCE_VALIDATION.md.
  // RSI 50–75 zone and pre-bar volatility contraction were dropped: both under-performed the base rate.
  const pts = [];
  const add = (key, ok, w, label) => pts.push({ key, ok: Boolean(ok), w, label });
  add('trend50', price > ma50, 15, 'Harga di atas MA50');
  if (ma200 != null) add('trend200', ma50 > ma200, 15, 'MA50 di atas MA200 (tren naik)');
  add('range52w', range.position != null && range.position >= 0.6, 15, 'Posisi atas rentang 52 minggu');
  add('rewardRisk', plan && plan.rewardRisk >= CONFIG.upgradeRewardRisk, 15, 'Ruang ke resistance ≥ 2R');
  add('breakout', bo && bo.signal, 20, 'Breakout penutupan tertinggi 60 hari dengan volume');
  add('rs', rs != null && rs > 0, 10, 'Lebih kuat dari IHSG 60 hari');
  add('momentum', mom != null && mom > 0, 5, 'Momentum 60 hari positif');
  const total = pts.reduce((s, p) => s + p.w, 0);
  const score = Math.round((pts.filter((p) => p.ok).reduce((s, p) => s + p.w, 0) / total) * 100);

  // Vetoes kept only where the validation showed worse-than-base outcomes in BOTH periods
  // (downtrend, resistance too close) plus liquidity floor and broker big distribution (flow: unvalidated).
  const vetoes = [];
  const warnings = [];
  if (avgValue < CONFIG.minAvgValue) vetoes.push('Likuiditas < Rp 1 M/hari (rata-rata 20 hari)');
  if (ma200 != null && price < ma50 && ma50 < ma200) vetoes.push('Tren turun (harga < MA50 < MA200)');
  if (plan && plan.rewardRisk < CONFIG.minRewardRisk) vetoes.push(`Resistance terlalu dekat (R:R ${plan.rewardRisk.toFixed(1)})`);
  const b = opts.bandar;
  if (b && b.signal === 'big_distribution') vetoes.push(`Distribusi broker besar (${num(b.netPct)?.toFixed(1)}%)`);
  if (limits && price >= limits.ara - idx.tickSize(limits.ara)) warnings.push('Harga menempel ARA — antrian beli sulit terisi');
  if (div.bearish) warnings.push('Bearish divergence RSI (historis tidak memperburuk hasil)');
  if (rsi != null && rsi > 85) warnings.push(`RSI ${rsi.toFixed(0)} sangat tinggi — momentum kuat, risiko volatil`);

  const confirmations = pts.filter((p) => p.ok).map((p) => p.label);
  const flowNotes = [];
  if (b && /accumulation/.test(b.signal || '')) flowNotes.push(`Akumulasi broker top-${b.top || 5}: ${num(b.netPct)?.toFixed(1)}% dari nilai`);
  if (b && b.signal === 'distribution') flowNotes.push(`Distribusi broker top-${b.top || 5}: ${num(b.netPct)?.toFixed(1)}%`);
  const fns = num(opts.foreignNetShare);
  if (fns != null && Math.abs(fns) >= 0.05) flowNotes.push(`Net asing ${(fns * 100).toFixed(1)}% dari nilai`);
  if (div.bullish) flowNotes.push('Bullish divergence RSI');

  const grade = vetoes.length ? 'C' : score >= CONFIG.gradeA ? 'A' : score >= CONFIG.gradeB ? 'B' : 'C';
  return {
    available: true, asOf: last.date, score, grade, confirmations, vetoes, warnings, notes: flowNotes, plan,
    limits: limits ? { ara: limits.ara, arb: limits.arb } : null,
    features: { ma50, ma200, rsi, atr: atrNow, avgValue20: avgValue, rs60: rs, momentum60: mom, range52w: range.position, breakout60: bo ? bo.isBreakout : null, volumeRatio: bo ? bo.volumeRatio : null, contractionPct: vc ? vc.percentile : null },
  };
}

/**
 * Apply confluence to a core signal (mode 'gate' | 'annotate' | 'off').
 * gate: STRONG_BUY with any veto or grade C -> BUY; BUY with grade A, R:R >= 2, no HIGH risk, data quality >= 80
 * and confidence >= 65 -> STRONG_BUY. Core BUY gates are never bypassed: WATCH/HOLD are never upgraded.
 */
function applyConfluence(sig, conf, mode = 'gate') {
  if (!conf || mode === 'off') return sig;
  sig.research = conf;
  if (!conf.available) return sig;
  if (conf.plan) sig.tradePlan = conf.plan;
  if (mode !== 'gate') return sig;
  const reasons = sig.reasons || (sig.reasons = []);
  const warnings = sig.warnings || (sig.warnings = []);
  if (sig.action === 'STRONG_BUY' && (conf.vetoes.length || conf.grade === 'C')) {
    sig.action = 'BUY';
    if (sig.category === 'STRONG_BUY') sig.category = 'TOP_BUY';
    sig.researchAdjustment = 'downgraded';
    warnings.push(`Strong Buy diturunkan: ${conf.vetoes[0] || `konfluensi riset rendah (${conf.score})`}`);
  } else if (sig.action === 'BUY' && conf.grade === 'A' && conf.plan && conf.plan.rewardRisk >= CONFIG.upgradeRewardRisk
    && sig.riskLevel !== 'HIGH' && (sig.dataQuality ?? 0) >= 80 && (sig.confidence ?? 0) >= 65) {
    sig.action = 'STRONG_BUY';
    if (['TOP_BUY', 'BELI_PAGI', 'BELI_SORE'].includes(sig.category)) sig.category = 'STRONG_BUY';
    sig.researchAdjustment = 'upgraded';
    reasons.push(`Konfluensi riset grade A (${conf.score}/100)`);
  }
  for (const c of conf.confirmations.slice(0, 3)) reasons.push(c);
  for (const n of conf.notes) reasons.push(n);
  for (const v of [...conf.vetoes, ...conf.warnings]) if (!warnings.includes(v)) warnings.push(v);
  return sig;
}

module.exports = { researchConfluence, applyConfluence, tradePlan, CONFIG };
