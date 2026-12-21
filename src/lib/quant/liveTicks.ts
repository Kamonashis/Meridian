import type { HistoryResponse, LiveTick } from './types';

/**
 * Pure, idempotent updater that applies a live quote tick to the active HistoryResponse.
 * Updates header spot metadata and the latest OHLCV bar without mutating historical bars.
 */
export function applyTickToHistory(history: HistoryResponse, tick: LiveTick): HistoryResponse {
  if (!history || !tick) return history;
  if (history.meta.symbol.toUpperCase() !== tick.symbol.toUpperCase()) return history;
  if (!Number.isFinite(tick.price) || tick.price <= 0) return history;

  const bars = history.bars;
  const nextMeta = {
    ...history.meta,
    regularMarketPrice: tick.price,
    previousClose: tick.prevClose > 0 ? tick.prevClose : history.meta.previousClose,
    regularMarketDayHigh: Math.max(history.meta.regularMarketDayHigh || 0, tick.dayHigh || tick.price, tick.price),
    regularMarketDayLow:
      history.meta.regularMarketDayLow > 0
        ? Math.min(history.meta.regularMarketDayLow, tick.dayLow > 0 ? tick.dayLow : tick.price, tick.price)
        : tick.dayLow > 0
          ? tick.dayLow
          : tick.price,
    regularMarketVolume: tick.volume > 0 ? Math.max(history.meta.regularMarketVolume || 0, tick.volume) : history.meta.regularMarketVolume,
  };

  if (bars.length === 0) {
    return { ...history, meta: nextMeta, provenance: 'LIVE' };
  }

  const last = bars[bars.length - 1];
  const prev = bars.length > 1 ? bars[bars.length - 2] : null;
  const nextClose = tick.price;
  const nextHigh = Math.max(last.high, nextClose, tick.dayHigh > 0 && ['1d', '1wk', '1mo'].includes(history.meta.interval) ? tick.dayHigh : nextClose);
  const nextLow = Math.min(last.low, nextClose, tick.dayLow > 0 && ['1d', '1wk', '1mo'].includes(history.meta.interval) ? tick.dayLow : nextClose);
  const nextVol = ['1d', '1wk', '1mo'].includes(history.meta.interval) && tick.volume > 0
    ? Math.max(last.volume, tick.volume)
    : last.volume;
  const nextTri = prev && prev.adjClose > 0 ? prev.totalReturnIndex * (nextClose / prev.adjClose) : last.totalReturnIndex;

  // Idempotent short-circuit if price, high, low, and volume are unchanged
  if (
    last.splitAdjClose === nextClose &&
    last.high === nextHigh &&
    last.low === nextLow &&
    last.volume === nextVol &&
    history.meta.regularMarketPrice === nextMeta.regularMarketPrice
  ) {
    return history;
  }

  const updatedLast = {
    ...last,
    close: nextClose,
    splitAdjClose: nextClose,
    adjClose: nextClose,
    high: nextHigh,
    low: nextLow,
    volume: nextVol,
    dollarVolume: nextVol * nextClose,
    totalReturnIndex: nextTri,
  };

  const nextBars = bars.slice(0, -1);
  nextBars.push(updatedLast);

  return {
    ...history,
    meta: nextMeta,
    bars: nextBars,
    provenance: 'LIVE',
  };
}

export function computeTickFlash(prevPrice: number | null | undefined, nextPrice: number): 'up' | 'down' | 'flat' {
  if (prevPrice === null || prevPrice === undefined || !Number.isFinite(prevPrice) || prevPrice <= 0) {
    return 'flat';
  }
  if (nextPrice > prevPrice) return 'up';
  if (nextPrice < prevPrice) return 'down';
  return 'flat';
}

export function buildWsUrl(protocol: string, host: string, path = '/ws/ticks'): string {
  const wsProto = protocol === 'https:' ? 'wss:' : 'ws:';
  return `${wsProto}//${host}${path}`;
}

export function formatUtcClock(timestampMs: number | null): string {
  if (!timestampMs || !Number.isFinite(timestampMs)) return '—';
  const d = new Date(timestampMs);
  return d.toISOString().slice(11, 19);
}
