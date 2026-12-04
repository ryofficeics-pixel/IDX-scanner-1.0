// Real-time last price + best bid/offer via stockbit-mcp/core getQuote (read-only).

const finite = (value) => {
  if (value == null || value === '') return null;
  const parsed = Number(String(value).replace(/,/g, ''));
  return Number.isFinite(parsed) ? parsed : null;
};

export function normalizeRealtimeQuote(quote) {
  const price = finite(quote?.price);
  if (!(price > 0)) return null;
  return {
    price,
    change:finite(quote?.change),
    changePct:finite(quote?.percentage),
    bid:finite(quote?.bestBid?.price),
    offer:finite(quote?.bestOffer?.price),
  };
}

export function createQuotesService(api, { concurrency = 3 } = {}) {
  if (typeof api?.getQuote !== 'function') throw new Error('Stockbit core export getQuote is required');
  return async function quotes(symbols) {
    const out = {};
    const errors = [];
    let index = 0;
    const worker = async () => {
      while (index < symbols.length) {
        const symbol = symbols[index++];
        try {
          const row = normalizeRealtimeQuote(await api.getQuote(symbol));
          if (row) out[symbol] = { ...row, fetchedAt:new Date().toISOString() };
          else errors.push(`${symbol}:EMPTY`);
        } catch (error) {
          const status = Number(error?.status);
          errors.push(`${symbol}:${error?.kind === 'auth' || status === 401 ? 'STOCKBIT_AUTH_FAILED' : status === 429 ? 'STOCKBIT_RATE_LIMITED' : 'STOCKBIT_SOURCE_FAILED'}`);
        }
      }
    };
    await Promise.all(Array.from({ length:Math.min(concurrency, symbols.length) }, worker));
    return { quotes:out, errors };
  };
}
