'use strict';

// Overlays a real-time last price (Stockbit gateway, user's own session) onto a delayed quote.
// The price is only marked verified while the exchange is in continuous trading; outside it the
// "real-time" price is just the last trade, so it keeps fetch semantics (unverified).

const { sessionContext } = require('./idxSession');

const LIVE = new Set(['MORNING', 'AFTERNOON', 'PRE_CLOSE']);

function applyRealtimeQuote(quote, realtime, now = new Date()) {
  if (!quote || !(Number(realtime?.price) > 0)) return quote;
  const price = Number(realtime.price);
  const live = LIVE.has(sessionContext(now).status);
  const previousClose = quote.previousClose > 0 ? quote.previousClose
    : Number.isFinite(Number(realtime.change)) ? price - Number(realtime.change) : null;
  return {
    ...quote,
    lastPrice:price,
    previousClose,
    changePct:previousClose > 0 ? (price / previousClose - 1) * 100 : quote.changePct,
    dayHigh:Math.max(Number(quote.dayHigh) || price, price),
    dayLow:Math.min(Number(quote.dayLow) || price, price),
    bid:realtime.bid ?? quote.bid ?? null,
    offer:realtime.offer ?? quote.offer ?? null,
    timestamp:live ? (realtime.fetchedAt || new Date(now).toISOString()) : quote.timestamp,
    timestampSource:live ? 'realtime' : quote.timestampSource,
    delayedPrice:quote.lastPrice,
    source:`${quote.source || 'quote'}+stockbit-realtime`,
  };
}

module.exports = { applyRealtimeQuote };
