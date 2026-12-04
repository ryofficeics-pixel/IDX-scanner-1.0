// Daily OHLCV bars via stockbit-mcp/core getBars. Read-only; one symbol at a time so the
// shared upstream rate limiter (and Stockbit's 12-rows-per-page paging) stays polite.

const MIN_BARS = 30;
const MAX_BARS = 300;

function clampBars(value) {
  const parsed = Math.round(Number(value));
  return Math.max(MIN_BARS, Math.min(Number.isFinite(parsed) ? parsed : 260, MAX_BARS));
}

const finite = (value) => (value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));

export function normalizeBar(bar) {
  const row = {
    date:String(bar?.date || '').slice(0, 10),
    open:finite(bar?.open), high:finite(bar?.high), low:finite(bar?.low), close:finite(bar?.close),
    volume:finite(bar?.volume), netForeign:finite(bar?.netForeign),
  };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !(row.close > 0) || !(row.open > 0) || !(row.high > 0) || !(row.low > 0)) return null;
  return row;
}

export function createBarsService(api) {
  if (typeof api?.getBars !== 'function') throw new Error('Stockbit core export getBars is required');
  return async function bars(symbols, count) {
    const want = clampBars(count);
    const out = {};
    const errors = [];
    for (const symbol of symbols) {
      try {
        const result = await api.getBars({ symbol, bars:want });
        const rows = (result?.bars || []).map(normalizeBar).filter(Boolean);
        if (rows.length) out[symbol] = rows;
        else errors.push(`${symbol}:EMPTY`);
      } catch (error) {
        const status = Number(error?.status);
        errors.push(`${symbol}:${error?.kind === 'auth' || status === 401 ? 'STOCKBIT_AUTH_FAILED' : status === 429 ? 'STOCKBIT_RATE_LIMITED' : 'STOCKBIT_SOURCE_FAILED'}`);
      }
    }
    return { bars:out, errors, barsRequested:want };
  };
}

export const internals = { clampBars, MIN_BARS, MAX_BARS };
