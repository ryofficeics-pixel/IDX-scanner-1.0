'use strict';

const cache = require('../lib/cache/memoryCache');
const redisCache = require('../lib/cache/redisCache');
const { getUniverse } = require('../lib/market/idxUniverse');
const { sessionContext } = require('../lib/market/idxSession');
const yahoo = require('../lib/providers/yahooProvider');
const idx = require('../lib/providers/idxProvider');
const idxApi = require('../lib/providers/idxApiProvider');
const idxData = require('../lib/providers/idxDataProvider');
const fallback = require('../lib/providers/fallbackProvider');
const { generateSignal } = require('../lib/engine/signalEngine');
const { generateBowSignal } = require('../lib/engine/bowEngine');
const { evaluateMomentumLeader } = require('../lib/engine/momentumLeader');
const { selectHistoryCandidates } = require('../lib/engine/candidateDiscovery');
const signalConfig = require('../lib/config/signalConfig');
const candidateState = require('../lib/store/candidateState');
const { completedDaily } = require('../lib/market/historyContext');
const { updateScanState } = require('../lib/runtime/scanState');
const foreignFlow = require('../lib/store/foreignFlowStore');
const ipotFlow = require('../lib/providers/ipotFlow');
const historyRouter = require('../lib/providers/historyRouter');
const tvChart = require('../lib/providers/tradingViewChartProvider');
const stockbitGateway = require('../lib/providers/stockbitGatewayProvider');
const stockbitDirect = require('../lib/providers/stockbitDirect');
const { applyRealtimeQuote } = require('../lib/market/realtimeOverlay');
const { researchConfluence, applyConfluence } = require('../lib/engine/researchConfluence');
const tradingCalendar = require('../lib/market/holidays');

const { setCors } = require('../lib/utils/http');
const { debugAllowed } = require('../lib/utils/security');
const { withTimeout, providerBudget } = require('../lib/utils/async');
function send(res, status, body) { res.status(status).json(body); }
function emptyRecs() {
  return { buyOnWeakness:[], bowWatch:[], strongBuy:[], momentumLeader:[], beliPagi:[], beliSore:[], topBuy:[], topGainers:[], accumulationProxy:[], distributionProxy:[], araCandidates:[], earlyMomentum:[], morningWatch:[], risk:[], hold:[], sell:[] };
}
function pushRec(recs, sig) {
  if (sig.action === 'STRONG_BUY') recs.strongBuy.push(sig);
  if (sig.category === 'BELI_PAGI') recs.beliPagi.push(sig);
  if (sig.category === 'BELI_SORE') recs.beliSore.push(sig);
  if (sig.action === 'BUY' || sig.category === 'TOP_BUY') recs.topBuy.push(sig);
  if (sig.changePct > 0) recs.topGainers.push(sig);
  if (sig.category === 'ACCUMULATION_PROXY') recs.accumulationProxy.push(sig);
  if (sig.category === 'DISTRIBUTION_PROXY') recs.distributionProxy.push(sig);
  if (sig.category === 'ARA_CANDIDATE') recs.araCandidates.push(sig);
  if (sig.category === 'EARLY_MOMENTUM') recs.earlyMomentum.push(sig);
  if (sig.category === 'MORNING_WATCH') recs.morningWatch.push(sig);
  if (sig.riskLevel === 'HIGH' || sig.category === 'RISK') recs.risk.push(sig);
  if (sig.action === 'HOLD' || sig.action === 'WATCH') recs.hold.push(sig);
  if (sig.action === 'SELL' || sig.action === 'AVOID') recs.sell.push(sig);
}
function pushBowRec(recs, bow) {
  if (!bow) return;
  if (bow.action === 'BOW_BUY') recs.buyOnWeakness.push(bow);
  else if (bow.action === 'WATCH' && bow.patterns?.length) recs.bowWatch.push(bow);
  else if (bow.category === 'Falling Knife' || bow.volume === 'Distribution') recs.risk.push({
    ...bow,
    action:'AVOID',
    category:'RISK',
    riskLevel:'HIGH',
    dataQuality:70,
    confidence:bow.score,
  });
}
function avgDailyVolume(candles, now) {
  // Exclude the forming daily bar from its own volume baseline.
  const all = completedDaily(candles || [], now)
    .map((c) => Number(c.volume))
    .filter((v) => Number.isFinite(v) && v > 0);
  const volumes = all.slice(-20);
  if (!volumes.length) return null;
  return volumes.reduce((sum, v) => sum + v, 0) / volumes.length;
}
function latestTimestamp(items, fallback) {
  const times = (items || [])
    .map((item) => item?.timestamp ? new Date(item.timestamp).getTime() : NaN)
    .filter((time) => Number.isFinite(time));
  if (!times.length) return fallback;
  return new Date(Math.max(...times)).toISOString();
}
async function mapLimit(items, limit, worker) {
  const out = [];
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      out[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length:Math.min(limit, items.length) }, run));
  return out;
}
async function getMarketQuote({ debug, forceQuoteFail }) {
  const errors = [];
  for (const [name, fetchFn] of [['IDX_API', () => idxApi.getStockQuote('^JKSE', { bypassCache:debug, timeoutMs:5000 })],
                                   ['IDX_SURFACE', () => idx.getIHSGQuote({ bypassCache:debug, timeoutMs:5000 })],
                                   ['YAHOO', () => withTimeout('YAHOO_IHSG', 9000, () => yahoo.getBatchQuotes(['^JKSE'], { forceQuoteFail, bypassCache:debug }))]]) {
    try {
      const q = await fetchFn();
      if (q) {
        const quote = q.quotes?.['^JKSE'] || q.ihsg || q;
        if (quote.lastPrice > 0) return { ...quote, source:name.toLowerCase() };
      }
    } catch (err) { errors.push(`${name}: ${err.message}`); }
  }
  throw new Error(`Market quote unavailable: ${errors.join('; ')}`);
}

module.exports = async function handler(req, res) {
  setCors(res);
  res.setHeader('Content-Type', 'application/json');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return send(res, 405, { ok:false, error:'METHOD_NOT_ALLOWED' });

  const scanStartedAt = new Date().toISOString();
  const providerStart = Date.now();
  const providerDeadline = providerStart + 45000;
  const bounded = providerBudget();
  const limit = Math.max(1, Math.min(Number(req.query?.limit) || 120, 1000));
  const offset = Math.max(0, Number(req.query?.offset) || 0);
  const debug = req.query?.debug === '1' && debugAllowed();
  const mockTime = debug && req.query?.mockTime ? new Date(String(req.query.mockTime)) : null;
  const now = mockTime && Number.isFinite(mockTime.getTime()) ? mockTime : new Date();
  const forceProviderFail = debug && req.query?.forceProviderFail === '1';
  const forceQuoteFail = debug && req.query?.forceQuoteFail === '1';
  const forceChartFail = debug && req.query?.forceChartFail === '1';
  const corruptOneSymbol = debug && req.query?.corruptOneSymbol === '1';
  const mockProviderDelayMs = debug ? Math.max(0, Math.min(Number(req.query?.mockProviderDelayMs) || 0, 10000)) : 0;
  const universe = getUniverse({ symbols:req.query?.symbols, limit, offset });
  const symbols = universe.map((row) => row.symbol);
  const cacheKey = `scan:${symbols.join(',')}:${debug ? JSON.stringify(req.query) : 'normal'}`;
  const cached = cache.get(cacheKey, 60 * 1000) || (await redisCache.get(cacheKey, 60 * 1000));
  if (cached && !cached.stale) {
    const payload = JSON.parse(JSON.stringify(cached.value));
    payload.diagnostics.cacheHit = true;
    payload.diagnostics.cacheAgeMs = cached.cacheAgeMs;
    payload.diagnostics.dataFreshness = cached.cacheAgeMs > 15 * 60 * 1000 ? 'stale' : 'cache';
    updateScanState({
      lastCacheStatus:'hit',
      lastSuccessfulScanAt:payload.generatedAt,
      lastScanValidCount:payload.summary?.valid || 0,
      lastScanFailedCount:payload.diagnostics?.failedSymbols?.length || 0,
      lastProviderStatus:payload.diagnostics?.providerFallbackStatus || payload.diagnostics?.providerPrimaryStatus || 'cache',
    });
    return send(res, 200, payload);
  }

  const generatedAt = now.toISOString();
  const marketDate = now.toLocaleDateString('en-CA', { timeZone:'Asia/Jakarta' });
  const session = sessionContext(now);
  const diagnostics = {
    provider:'pending',
    providerPrimaryStatus:'not_attempted',
    providerFallbackStatus:'not_attempted',
    providerLatencyMs:0,
    cacheHit:false,
    cacheAgeMs:0,
    debugFlags:debug ? { forceProviderFail, forceQuoteFail, forceChartFail, corruptOneSymbol, mockProviderDelayMs, mockTime:Boolean(mockTime) } : null,
    scanStartedAt,
    scanFinishedAt:null,
    dataFreshness:'live',
    failedSymbols:[],
    validRatio:0,
    noDataRatio:0,
    warnings:[],
    errors:[],
    candidatePass1Count:0,
    historyCandidateCount:0,
    setupCandidateCount:0,
    triggeredCandidateCount:0,
    confirmedCandidateCount:0,
    extendedCandidateCount:0,
    historyFetchLatencyMs:0,
    signalLatencyMs:0,
  };
  let provider;
  if (!forceProviderFail) {
    try {
      provider = await bounded('IDX_BATCH_QUOTES', 15000, () =>
        idxData.getBatchQuotes(symbols, { bypassCache:debug, timeoutMs:15000 })
      );
      if (!provider.quotes || Object.keys(provider.quotes).length === 0) {
        throw new Error('No quotes from IDX data provider');
      }
    } catch (error) {
      diagnostics.errors.push(`IDX data provider failed: ${error.message}`);
      diagnostics.providerPrimaryStatus = 'error';
      try {
        provider = await bounded('YAHOO_BATCH_QUOTES', 15000, () =>
          yahoo.getBatchQuotes(symbols, { forceQuoteFail, forceChartFail, delayMs:mockProviderDelayMs, bypassCache:debug })
        );
      } catch (err2) {
        diagnostics.errors.push(`Yahoo fallback failed: ${err2.message}`);
      }
    }
  }
  if (!provider || !provider.quotes || !Object.keys(provider.quotes).length) {
    if (!provider) provider = fallback.structuredFailure(symbols, 'ALL_PROVIDERS_FAILED');
    provider.providerPrimaryStatus = 'error';
    provider.providerFallbackStatus = 'error';
    diagnostics.errors.push('All providers failed; no quote data available');
  }
  // Determine actual source from the first quote's metadata
  const firstQuote = Object.values(provider.quotes || {}).find((q) => q.lastPrice != null);
  diagnostics.provider = firstQuote?.source || 'unknown';
  diagnostics.providerPrimaryStatus = firstQuote ? 'ok' : 'error';
  diagnostics.providerFallbackStatus = provider.failedSymbols?.length ? 'partial-fallback' : 'ok';
  diagnostics.providerLatencyMs = Date.now() - providerStart;
  diagnostics.failedSymbols = provider.failedSymbols || [];
  diagnostics.warnings = [...(diagnostics.warnings || []), ...(provider.warnings || [])];
  let ihsg = null;
  // Fetch IDX live flow data in parallel with IHSG quote — non-fatal if it fails.
  let idxFlow = new Map();
  try {
    [ihsg, idxFlow] = await Promise.all([
      bounded('MARKET_QUOTE', 12000, () => getMarketQuote({ debug, forceQuoteFail })).catch((err) => {
        diagnostics.warnings.push(`IHSG provider failed: ${err.message}`);
        return null;
      }),
      bounded('IDX_STOCK_SUMMARY', 9000, () => idx.getBatchStockSummary({ bypassCache:debug })).catch((err) => {
        diagnostics.warnings.push(`IDX stock summary failed: ${err.message}`);
        return new Map();
      }),
    ]);
  } catch (error) {
    diagnostics.warnings.push(`Parallel provider fetch failed: ${error.message}`);
  }
  if (idxFlow.size > 0) {
    diagnostics.idxFlowCount = idxFlow.size;
    if (!diagnostics.provider || diagnostics.provider === 'yahoo-finance') {
      diagnostics.provider = 'yahoo-finance+idx-flow';
    }
  }
  const market = {
    ihsgPrice: ihsg?.lastPrice ?? null,
    ihsgChangePct: ihsg?.previousClose > 0 && ihsg?.lastPrice > 0 ? ((ihsg.lastPrice - ihsg.previousClose) / ihsg.previousClose) * 100 : ihsg?.changePct ?? null,
    source: ihsg?.source || 'yahoo-finance',
    timestamp: ihsg?.timestamp || generatedAt,
  };

  const recs = emptyRecs();
  const signals = [];
  const meta = new Map(universe.map((row) => [row.symbol, row]));
  const allQuotes = Object.values(provider.quotes || {})
    .filter((q) => q.symbol !== '^JKSE' && q.lastPrice != null);
  diagnostics.candidatePass1Count = allQuotes.length;
  const priorStates = debug ? [] : await candidateState.read(symbols, now);
  const discoveryQuotes = allQuotes.map((quote) => ({
    ...quote,
    netBuy:quote.netBuy ?? idxFlow.get(quote.symbol)?.netBuy ?? null,
  }));
  const candidates = selectHistoryCandidates(discoveryQuotes, priorStates, Math.min(signalConfig.historyCandidateLimit, allQuotes.length));
  diagnostics.historyCandidateCount = candidates.length;
  const historyBySymbol = {};
  let ipotFlows = new Map();
  if (!debug && ipotFlow.enabled()) {
    try {
      const r = await bounded('IPOT_FLOW', 12000, () => ipotFlow.collectIpotFlow(candidates, idxFlow, now, { budgetMs:9000 }));
      ipotFlows = r.flows;
      diagnostics.ipotFlowCount = r.flows.size;
      diagnostics.ipotFlowSession = r.date;
      diagnostics.ipotFlowAttempted = r.attempted;
      if (r.errors.length) diagnostics.ipotFlowErrors = r.errors;
      if (r.attempted && !r.flows.size) diagnostics.warnings.push(`IPOT flow returned no data${r.errors[0] ? ` (${r.errors[0]})` : ''}`);
    } catch (error) {
      diagnostics.warnings.push(`IPOT flow failed: ${error.message}`);
    }
  }
  let ihsgDaily = [];
  try {
    ihsgDaily = await bounded('IHSG_DAILY', 5000, () => idxApi.getDailyHistory('^JKSE', '1y', '1d'));
    if (!ihsgDaily.length) throw new Error('EMPTY_IHSG_HISTORY');
  } catch (_) {
    try {
      ihsgDaily = await bounded('YAHOO_IHSG_DAILY', 5000, () => yahoo.getDailyHistory('^JKSE', '1y', '1d'));
      if (!ihsgDaily.length) throw new Error('EMPTY_IHSG_HISTORY');
    } catch (_2) {
      try {
        const tv = await bounded('TV_IHSG_DAILY', 6000, () => tvChart.getBatchHistory(['^JKSE'], { timeframe:'1D', count:300, timeoutMs:5000 }));
        ihsgDaily = tv.rows.get('^JKSE') || [];
      } catch (_3) { ihsgDaily = []; }
    }
  }
  ihsgDaily = completedDaily(ihsgDaily, now);
  const ihsgCloses = ihsgDaily.map((c) => Number(c.close)).filter(Number.isFinite);
  const ihsgReturn3M = ihsgCloses.length > 63 && ihsgCloses.at(-64) > 0
    ? (ihsgCloses.at(-1) / ihsgCloses.at(-64) - 1) * 100
    : null;
  const historyFailures = new Set();
  const historyStartedAt = Date.now();
  const routed = await historyRouter.getBatchHistory(candidates.map((q) => q.symbol), { now, bounded });
  for (const q of candidates) {
    const row = routed.bySymbol[q.symbol];
    historyBySymbol[q.symbol] = {
      daily:completedDaily(row.daily, now),
      intraday:row.intraday,
      dailySource:row.dailySource,
      intradaySource:row.intradaySource,
    };
    historyBySymbol[q.symbol].avgVolume20 = avgDailyVolume(historyBySymbol[q.symbol].daily, now);
  }
  // Preserve partial result mode: history failures mark diagnostics but never abort the scan.
  for (const symbol of routed.diagnostics.failed) historyFailures.add(symbol);
  diagnostics.historyDailySources = routed.diagnostics.dailySources;
  diagnostics.historyIntradaySources = routed.diagnostics.intradaySources;
  if (routed.diagnostics.fallbackErrors.length) diagnostics.historyFallbackErrors = routed.diagnostics.fallbackErrors;
  diagnostics.historyFetchLatencyMs = Date.now() - historyStartedAt;
  diagnostics.providerBudgetExhausted = Date.now() >= providerDeadline;
  if (historyFailures.size) {
    diagnostics.failedSymbols = [...new Set([...(diagnostics.failedSymbols || []), ...historyFailures])];
    diagnostics.warnings.push(`Partial history unavailable for ${historyFailures.size} symbol(s)`);
  }

  const signalStartedAt = Date.now();
  // Real-time overlay (optional Stockbit gateway): free feeds lag ~10 min, so candidates get the
  // live last price during continuous trading. Failure keeps the delayed quote.
  let realtimeQuotes = {};
  // Serverless session in Redis (STOCKBIT_REFRESH_TOKEN) is preferred; the self-hosted gateway is the alternative.
  const realtimeSource = stockbitDirect.configurationStatus().configured ? 'stockbit-direct'
    : stockbitGateway.configurationStatus().configured ? 'stockbit-gateway' : null;
  if (!debug && realtimeSource && ['MORNING', 'AFTERNOON', 'PRE_CLOSE'].includes(session.status)) {
    const rtSymbols = candidates.slice().sort((a, b) => (Number(b.volume) * Number(b.lastPrice) || 0) - (Number(a.volume) * Number(a.lastPrice) || 0)).slice(0, 60).map((q) => q.symbol);
    const fetchRealtime = realtimeSource === 'stockbit-direct'
      ? () => stockbitDirect.getRealtimeQuotes(rtSymbols)
      : () => stockbitGateway.getRealtimeQuotes(rtSymbols, { timeoutMs:7500 });
    const rt = await bounded('STOCKBIT_REALTIME', 9000, fetchRealtime).catch((error) => ({ quotes:{}, errors:[error.message] }));
    diagnostics.realtimeSource = realtimeSource;
    realtimeQuotes = rt.quotes || {};
    diagnostics.realtimeQuoteCount = Object.keys(realtimeQuotes).length;
    if (rt.errors?.length) diagnostics.realtimeQuoteErrors = rt.errors.slice(0, 5);
  }
  for (const symbol of symbols) {
    const baseQuote = provider.quotes?.[symbol];
    const q = (baseQuote && realtimeQuotes[symbol] ? applyRealtimeQuote(baseQuote, realtimeQuotes[symbol], now) : baseQuote) || { symbol, yahooSymbol:`${symbol}.JK`, lastPrice:null, previousClose:null, timestamp:generatedAt, source:'none' };
    if (corruptOneSymbol && symbol === symbols[0]) {
      q.lastPrice = -1;
      q.previousClose = 0;
      q.dayHigh = 1;
      q.dayLow = 2;
    }
    const row = meta.get(symbol) || {};
    // Enrich stock with live IDX flow data when available — provides brokerBuy/Sell,
    // foreignBuy/Sell, netBuy, freqBuy/Sell without requiring a manual CSV upload.
    // Fields are only applied when the IDX endpoint returned data for this symbol;
    // existing Yahoo-sourced fields (price, volume) are never overwritten.
    const ipotEntry = ipotFlows.get(symbol);
    const flow = idxFlow.get(symbol) || ipotEntry?.flow;
    const stock = {
      ...q,
      avgVolume20:historyBySymbol[symbol]?.avgVolume20 ?? q.avgVolume20,
      name: q.name || row.name || symbol,
      ...(flow ? {
        brokerBuy:   q.brokerBuy   ?? flow.brokerBuy,
        brokerSell:  q.brokerSell  ?? flow.brokerSell,
        foreignBuy:  q.foreignBuy  ?? flow.foreignBuy,
        foreignSell: q.foreignSell ?? flow.foreignSell,
        netBuy:      q.netBuy      ?? flow.netBuy,
        freqBuy:     q.freqBuy     ?? flow.freqBuy,
        freqSell:    q.freqSell    ?? flow.freqSell,
        avgVolume20: historyBySymbol[symbol]?.avgVolume20 ?? q.avgVolume20 ?? null,
      } : {}),
    };
    // Persist today's IDX flow data for 3-day cumulative computation
    if (!debug && stock.netBuy != null && (flow?.tradeDate === marketDate || flow?.source === 'ipot')) {
      await bounded('FLOW_RECORD', 1500, () => foreignFlow.record(symbol, stock.netBuy, stock.foreignBuy, stock.foreignSell, flow.tradeDate)).catch(() => null);
    }
    const histories = { ...(historyBySymbol[symbol] || {}), ihsgDaily, now };
    const sig = generateSignal(stock, market, session, histories);
    if (ipotEntry?.bandar) sig.bandar = ipotEntry.bandar;
    // Research confluence (engines/ from the Vestora study): trade plan + STRONG_BUY up/downgrade.
    // RESEARCH_CONFLUENCE=off|annotate|gate (default gate). Never blocks the scan.
    const confluenceMode = process.env.RESEARCH_CONFLUENCE || 'gate';
    if (confluenceMode !== 'off' && histories.daily && histories.daily.length) {
      try {
        const fb = Number(stock.foreignBuy), fsell = Number(stock.foreignSell), tv = Number(sig.tradedValue);
        const foreignNetShare = Number.isFinite(fb) && Number.isFinite(fsell) && tv > 0 && fb + fsell <= 2 * tv ? (fb - fsell) / tv : null;
        const conf = researchConfluence(histories.daily, ihsgDaily, { price:stock.lastPrice, previousClose:stock.previousClose, date:marketDate, bandar:sig.bandar, foreignNetShare });
        applyConfluence(sig, conf, confluenceMode);
      } catch (error) {
        diagnostics.warnings.push(`Research confluence failed for ${symbol}: ${error.message}`);
      }
    }
    signals.push(sig);
    pushRec(recs, sig);
    if (histories.daily && histories.daily.length) {
      // Enrich with 3-day cumulative foreign net buy
      const cum3d = stock.netBuy != null ? await bounded('FLOW_HISTORY', 1500, () => foreignFlow.getCumulative3d(symbol, now)).catch(() => null) : null;
      if (cum3d) {
        stock.cumulative3dNetBuy = cum3d.cumulative;
        stock.cumulative3dDays = cum3d.days;
      }
      const bow = generateBowSignal(stock, { ...market, ihsgReturn3M }, histories);
      sig.buyOnWeakness = bow;
      pushBowRec(recs, bow);
      const leader = evaluateMomentumLeader(symbol, histories.daily, ihsgDaily, now);
      sig.momentumLeader = leader;
      if (leader.eligible) recs.momentumLeader.push({ ...leader, name:stock.name, lastPrice:stock.lastPrice, changePct:sig.changePct });
    }
  }
  diagnostics.signalLatencyMs = Date.now() - signalStartedAt;
  diagnostics.setupCandidateCount = signals.filter((signal) => ['SETUP', 'ARMED'].includes(signal.signalPhase)).length;
  diagnostics.triggeredCandidateCount = signals.filter((signal) => signal.signalPhase === 'TRIGGERED').length;
  diagnostics.confirmedCandidateCount = signals.filter((signal) => signal.signalPhase === 'CONFIRMED').length;
  diagnostics.extendedCandidateCount = signals.filter((signal) => signal.signalPhase === 'EXTENDED').length;
  if (!debug) await candidateState.save(signals, now);
  Object.keys(recs).forEach((key) => {
    if (key === 'buyOnWeakness' || key === 'bowWatch') {
      recs[key].sort((a, b) => {
        const aBoom = a.morningBoom?.score ?? 0;
        const bBoom = b.morningBoom?.score ?? 0;
        if (bBoom !== aBoom) return bBoom - aBoom;
        return (b.score || 0) - (a.score || 0);
      });
    } else {
      recs[key].sort((a, b) => (b.score - a.score) || ((b.changePct || 0) - (a.changePct || 0)));
    }
    if (!debug) recs[key] = recs[key].slice(0, key === 'hold' ? 40 : ['buyOnWeakness', 'bowWatch'].includes(key) ? 30 : 20);
  });
  const valid = signals.filter((s) => s.dataQuality >= 40).length;
  const noData = signals.filter((s) => s.action === 'NO_DATA').length;
  const errorCount = diagnostics.failedSymbols.length + diagnostics.errors.length;
  diagnostics.providerCoverage = symbols.length ? valid / symbols.length : 0;
  diagnostics.validRatio = symbols.length ? valid / symbols.length : 0;
  diagnostics.noDataRatio = symbols.length ? noData / symbols.length : 0;
  diagnostics.scanFinishedAt = new Date().toISOString();
  diagnostics.providerDataTimestamp = latestTimestamp(Object.values(provider.quotes || {}), generatedAt);
  if (!valid) diagnostics.dataFreshness = 'no-data';
  const payload = {
    ok:true,
    generatedAt,
    lastUpdated:diagnostics.providerDataTimestamp,
    marketDate,
    tradingDay:tradingCalendar.isTradingDay(marketDate),
    lastTradingDate:tradingCalendar.isTradingDay(marketDate) ? marketDate : tradingCalendar.previousTradingDay(marketDate),
    timezone:'Asia/Jakarta',
    session:{ status:session.status, sessionProgress:session.sessionProgress, expectedVolumeProgress:session.expectedVolumeProgress, closedReason:session.closedReason || null, holiday:session.holiday || null },
    market,
    summary:{
      scanned:symbols.length,
      valid,
      noData,
      buyOnWeaknessCount:recs.buyOnWeakness.length,
      bowWatchCount:recs.bowWatch.length,
      morningBoomCount:recs.buyOnWeakness.filter((b) => (b.morningBoom?.score ?? 0) >= 50).length,
      strongBuyCount:recs.strongBuy.length,
      momentumLeaderCount:recs.momentumLeader.length,
      researchUpgradedCount:signals.filter((s) => s.researchAdjustment === 'upgraded').length,
      researchDowngradedCount:signals.filter((s) => s.researchAdjustment === 'downgraded').length,
      buyCount:signals.filter((s) => s.action === 'BUY' || s.action === 'STRONG_BUY').length,
      holdCount:signals.filter((s) => s.action === 'HOLD' || s.action === 'WATCH').length,
      sellCount:signals.filter((s) => s.action === 'SELL' || s.action === 'AVOID').length,
      topGainerCount:recs.topGainers.length,
      accumulationProxyCount:recs.accumulationProxy.length,
      distributionProxyCount:recs.distributionProxy.length,
      araCandidateCount:recs.araCandidates.length,
      earlyMomentumCount:recs.earlyMomentum.length,
      morningWatchCount:recs.morningWatch.length,
      errorCount,
    },
    recommendations:recs,
    diagnostics,
  };
  cache.set(cacheKey, payload);
  await redisCache.set(cacheKey, payload);
  updateScanState({
    lastCacheStatus:'miss',
    lastSuccessfulScanAt:valid ? generatedAt : null,
    lastScanValidCount:valid,
    lastScanFailedCount:diagnostics.failedSymbols.length,
    lastProviderStatus:`primary:${diagnostics.providerPrimaryStatus},fallback:${diagnostics.providerFallbackStatus}`,
  });
  return send(res, 200, payload);
};
