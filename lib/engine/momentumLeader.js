'use strict';

// Momentum Leader (STRONG BUY swing) — end-of-day signal on completed daily bars.
//
// Rules were chosen on 2021-06..2024-05 and checked on 2024-06..2026-12 with
// next-open entry, 0.15%/0.25% fees and liquidity-based slippage
// (see reports/momentum-leader-backtest-2026-12-03.md). Entry triggers alone
// did not reliably beat random entries from the same filtered pool; the edge
// came from the market regime + relative-strength filter + trailing exit.
// Follow the exit plan: the backtested win rate is ~35-40% and profits come
// from a minority of large winners.
// VALIDATION WARNING: on an unseen universe (IDX ranks 301-620) the same rules
// lost money in 3 of 4 sub-periods (2021-06..2025-06) and were positive only in
// the 2025-26 rally. Treat this as a large-cap, bull-regime idea, not a proven edge.

const { completedDaily } = require('../market/historyContext');

const RULES = Object.freeze({
  minBars:200,
  minTradedValue20:5e9,
  minRelativeStrength3M:15,
  volumeMultiple:1.5,
  near52wHigh:0.95,
  closeRangePosition:0.6,
  maxDayGainPct:15,
  stopAtr:2,
  trailMa:10,
  maxHoldDays:30,
});

const BACKTEST = Object.freeze({
  universe:'Top 300 IDX by current market cap (survivorship-biased)',
  train:{ period:'2021-06..2024-05', trades:282, winRatePct:33.7, avgNetPct:1.99, profitFactor:1.49 },
  test:{ period:'2024-06..2026-12', trades:363, winRatePct:38.8, avgNetPct:5.75, profitFactor:2.3 },
  weakYears:'2024 avg +0.95%, 2026 avg +0.68%',
  unseenUniverse:{ ranks:'301-620', trades:283, winRatePct:29.3, avgNetPct:1.36, profitFactor:1.19, note:'Negative in 3 of 4 sub-periods; positive only 2025-07..2026-12' },
});

const n = (v) => (v == null || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null));
const sma = (a, len, end = a.length - 1) => {
  if (end + 1 < len) return null;
  let s = 0;
  for (let i = end - len + 1; i <= end; i++) s += a[i];
  return s / len;
};

function atr(rows, len = 14) {
  if (rows.length < len + 1) return null;
  const tr = rows.map((r, i) => (i ? Math.max(r.high - r.low, Math.abs(r.high - rows[i - 1].close), Math.abs(r.low - rows[i - 1].close)) : r.high - r.low));
  return sma(tr, len);
}

function cleanBars(rows) {
  return rows.map((r) => ({ date:r.date || r.timestamp, open:n(r.open), high:n(r.high), low:n(r.low), close:n(r.close), volume:n(r.volume) ?? 0 }))
    .filter((r) => r.open > 0 && r.high > 0 && r.low > 0 && r.close > 0);
}

function evaluateMomentumLeader(symbol, dailyRows = [], ihsgRows = [], now = new Date()) {
  const bars = cleanBars(completedDaily(dailyRows, now));
  const ihsg = cleanBars(completedDaily(ihsgRows, now));
  const fail = (reason) => ({ symbol, action:'NONE', eligible:false, reasons:[], rejectReasons:[reason] });
  if (bars.length < RULES.minBars) return fail('Riwayat harian < 200 bar');
  if (ihsg.length < 64) return fail('Riwayat IHSG tidak cukup');

  const i = bars.length - 1;
  const last = bars[i];
  const c = bars.map((r) => r.close);
  const v = bars.map((r) => r.volume);
  const ma10 = sma(c, 10), ma20 = sma(c, 20), ma50 = sma(c, 50), ma200 = sma(c, 200);
  const vol20 = sma(v, 20, i - 1);
  const tradedValue20 = sma(bars.map((r) => r.close * r.volume), 20);
  const atr14 = atr(bars);
  const prior = bars.slice(Math.max(0, i - 252), i);
  const high52 = Math.max(...prior.map((r) => r.high));
  const high55 = Math.max(...bars.slice(Math.max(0, i - 55), i).map((r) => r.high));
  const ic = ihsg.map((r) => r.close);
  const ihsgMa50 = sma(ic, 50);
  const ihsgLast = ic[ic.length - 1];
  const ihsgRet3M = (ihsgLast / ic[ic.length - 64] - 1) * 100;
  const ret3M = (last.close / c[i - 63] - 1) * 100;
  const rs = ret3M - ihsgRet3M;
  const dayGain = (last.close / c[i - 1] - 1) * 100;
  const range = last.high - last.low;
  const rangePos = range > 0 ? (last.close - last.low) / range : 1;
  const volRatio = vol20 > 0 ? last.volume / vol20 : null;

  const checks = [
    [ihsgLast > ihsgMa50, 'IHSG di atas MA50 (rezim pasar sehat)', 'IHSG di bawah MA50 — rezim pasar lemah, STRONG BUY dimatikan'],
    [tradedValue20 >= RULES.minTradedValue20, `Likuid: nilai transaksi 20h Rp${(tradedValue20 / 1e9).toFixed(1)}B`, 'Nilai transaksi 20h < Rp5B'],
    [rs >= RULES.minRelativeStrength3M, `RS 3 bulan +${rs.toFixed(1)} poin vs IHSG`, `RS 3 bulan ${rs.toFixed(1)} poin vs IHSG (min +15)`],
    [ma50 > ma200 && last.close > ma50, 'Tren naik: harga > MA50 > MA200', 'Struktur tren belum naik (harga/MA50/MA200)'],
    [volRatio >= RULES.volumeMultiple, `Volume ${volRatio?.toFixed(2)}x rata-rata 20h`, `Volume ${volRatio == null ? '-' : volRatio.toFixed(2)}x (min 1.5x)`],
  ];
  const near52 = last.close >= RULES.near52wHigh * high52 && last.close > ma20 && ma20 > ma50 && last.close > last.open;
  const breakout55 = last.close > high55 && rangePos >= RULES.closeRangePosition && dayGain < RULES.maxDayGainPct;
  checks.push([near52 || breakout55,
    breakout55 ? `Breakout high 55 hari (${Math.round(high55)})` : `Dekat high 52 minggu (${Math.round(high52)})`,
    'Belum ada pemicu: breakout high 55h (close kuat) atau candle hijau dekat high 52 minggu']);

  const reasons = checks.filter(([ok]) => ok).map(([, yes]) => yes);
  const rejectReasons = checks.filter(([ok]) => !ok).map(([, , no]) => no);
  const eligible = rejectReasons.length === 0;
  const stopLoss = Math.round(last.close - RULES.stopAtr * atr14);
  const score = Math.round(Math.min(100, 50 + Math.min(rs, 60) * 0.5 + Math.min(volRatio || 0, 4) * 5));

  return {
    symbol,
    action:eligible ? 'STRONG_BUY' : 'NONE',
    category:'MOMENTUM_LEADER',
    eligible,
    signalDate:String(last.date || '').slice(0, 10),
    lastClose:last.close,
    score:eligible ? score : 0,
    relativeStrength3M:Number(rs.toFixed(1)),
    volumeRatio:volRatio == null ? null : Number(volRatio.toFixed(2)),
    trigger:breakout55 ? 'BREAKOUT_55D' : near52 ? 'NEAR_52W_HIGH' : null,
    plan:eligible ? {
      entry:'Beli di open sesi berikutnya (jangan kejar bila gap > +4%)',
      stopLoss,
      stopPct:Number(((stopLoss / last.close - 1) * 100).toFixed(1)),
      trailingExit:`Jual saat close di bawah MA${RULES.trailMa} (sekarang ${Math.round(ma10)})`,
      maxHoldDays:RULES.maxHoldDays,
      positionSizing:'Risiko maks 1% modal per trade: lot = (1% modal) / (entry - stop)',
    } : null,
    reasons,
    rejectReasons,
    backtest:BACKTEST,
  };
}

module.exports = { evaluateMomentumLeader, RULES, BACKTEST };
