import type { HistoryResponse, Interval, LiveTick, OHLCVBar } from './types';

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const INTRADAY_INTERVALS = new Set<Interval>(['1m', '5m', '15m', '1h']);
const CALENDAR_INTERVALS = new Set<Interval>(['1d', '1wk', '1mo']);
const CLOSED_MARKET_STATES = new Set(['CLOSED', 'PRE', 'PREPRE', 'POST', 'POSTPOST']);

const dateFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getIntervalDurationMs(interval: Interval): number | null {
  switch (interval) {
    case '1m': return MINUTE_MS;
    case '5m': return 5 * MINUTE_MS;
    case '15m': return 15 * MINUTE_MS;
    case '1h': return HOUR_MS;
    default: return null;
  }
}

function formatIntradayTime(ms: number): string {
  return new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
}

function formatCalendarDate(ms: number, timeZone?: string): string {
  const tz = timeZone && timeZone.trim() ? timeZone.trim() : 'UTC';
  let formatter = dateFormatterCache.get(tz);
  if (!formatter) {
    try {
      formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
      dateFormatterCache.set(tz, formatter);
    } catch {
      return new Date(ms).toISOString().slice(0, 10);
    }
  }
  try {
    return formatter.format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

function parseDateOnlyToUtcMs(dateStr: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return null;
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isFinite(ms) ? ms : null;
}

function resolveBarTimestampMs(bar: OHLCVBar): number {
  if (Number.isFinite(bar.timestamp) && bar.timestamp > 1e11) {
    return bar.timestamp;
  }
  const trimmed = bar.time.trim();
  const isoCandidate = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
  const withZone = /Z$|[+-]\d{2}:?\d{2}$/.test(isoCandidate) ? isoCandidate : `${isoCandidate}Z`;
  const parsed = Date.parse(withZone);
  return Number.isFinite(parsed) ? parsed : bar.timestamp;
}

function getWeekStartDateStr(dateStr: string): string {
  const ms = parseDateOnlyToUtcMs(dateStr);
  if (ms === null) return dateStr;
  const d = new Date(ms);
  const mondayOffset = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - mondayOffset);
  return d.toISOString().slice(0, 10);
}

function getMonthStartDateStr(dateStr: string): string {
  return dateStr.length >= 7 ? `${dateStr.slice(0, 7)}-01` : dateStr;
}

function computeHourlyPhaseOffsetMs(bars: OHLCVBar[]): number {
  // Use the penultimate bar when available because Yahoo may emit a trailing partial live bar
  const refBar = bars.length > 1 ? bars[bars.length - 2] : bars[0];
  const refMs = resolveBarTimestampMs(refBar);
  if (!Number.isFinite(refMs)) return 0;
  const rawOffset = ((refMs % HOUR_MS) + HOUR_MS) % HOUR_MS;
  return Math.floor(rawOffset / MINUTE_MS) * MINUTE_MS;
}

export interface CandleBucket {
  key: string | number;
  time: string;
  timestamp: number;
}

/**
 * Computes the aligned candle bucket for a given epoch timestamp and bar interval.
 * Hourly bars preserve the exchange's minute phase offset (e.g. :30 for US equities, :00 for crypto).
 */
export function resolveCandleBucket(
  tsMs: number,
  interval: Interval,
  timeZone?: string,
  hourlyPhaseOffsetMs = 0,
): CandleBucket {
  const durationMs = getIntervalDurationMs(interval);
  if (durationMs !== null) {
    const offset = interval === '1h' ? hourlyPhaseOffsetMs : 0;
    const startMs = Math.floor((tsMs - offset) / durationMs) * durationMs + offset;
    return {
      key: startMs,
      time: formatIntradayTime(startMs),
      timestamp: startMs,
    };
  }

  const dayStr = formatCalendarDate(tsMs, timeZone);
  if (interval === '1wk') {
    const weekStr = getWeekStartDateStr(dayStr);
    return {
      key: weekStr,
      time: weekStr,
      timestamp: parseDateOnlyToUtcMs(weekStr) ?? tsMs,
    };
  }
  if (interval === '1mo') {
    const monthStr = getMonthStartDateStr(dayStr);
    return {
      key: monthStr,
      time: monthStr,
      timestamp: parseDateOnlyToUtcMs(monthStr) ?? tsMs,
    };
  }
  return {
    key: dayStr,
    time: dayStr,
    timestamp: parseDateOnlyToUtcMs(dayStr) ?? tsMs,
  };
}

function resolveExistingBarBucketKey(bar: OHLCVBar, interval: Interval, hourlyPhaseOffsetMs: number): string | number {
  const durationMs = getIntervalDurationMs(interval);
  if (durationMs !== null) {
    const barMs = resolveBarTimestampMs(bar);
    const offset = interval === '1h' ? hourlyPhaseOffsetMs : 0;
    return Math.floor((barMs - offset) / durationMs) * durationMs + offset;
  }
  const datePart = bar.time.trim().slice(0, 10);
  if (interval === '1wk') return getWeekStartDateStr(datePart);
  if (interval === '1mo') return getMonthStartDateStr(datePart);
  return datePart;
}

/**
 * Pure, idempotent updater that applies a live quote tick to the active HistoryResponse.
 * Updates the active candle in-place within the current timeframe bucket, and appends a
 * fresh candle when the quote timestamp crosses into a newer timeframe bucket.
 */
export function applyTickToHistory(history: HistoryResponse, tick: LiveTick): HistoryResponse {
  if (!history || !tick) return history;
  if (history.meta.symbol.toUpperCase() !== tick.symbol.toUpperCase()) return history;
  if (!Number.isFinite(tick.price) || tick.price <= 0) return history;

  const interval = history.meta.interval;
  const isIntraday = INTRADAY_INTERVALS.has(interval);
  const isCalendar = CALENDAR_INTERVALS.has(interval);
  const bars = history.bars;

  const tickMs = Number.isFinite(tick.timestamp) && tick.timestamp > 0 ? tick.timestamp : tick.receivedAt;
  const hasValidTickMs = Number.isFinite(tickMs) && tickMs > 0;
  const prevCumVol = history.meta.regularMarketVolume || 0;

  // Determine whether this tick crosses into a newer candle bucket
  let shouldAppendNewBar = false;
  let newBucket: CandleBucket | null = null;
  let isNewCalendarDay = false;
  let isStaleForBars = false;

  if (bars.length > 0 && hasValidTickMs) {
    const last = bars[bars.length - 1];
    const tz = history.meta.timezone;
    const hourlyPhase = interval === '1h' ? computeHourlyPhaseOffsetMs(bars) : 0;
    const lastKey = resolveExistingBarBucketKey(last, interval, hourlyPhase);
    const tickBucket = resolveCandleBucket(tickMs, interval, tz, hourlyPhase);

    const lastDay = isIntraday
      ? formatCalendarDate(resolveBarTimestampMs(last), tz)
      : last.time.trim().slice(0, 10);
    const tickDay = formatCalendarDate(tickMs, tz);
    isNewCalendarDay = tickDay > lastDay;

    if (tickBucket.key < lastKey) {
      isStaleForBars = true;
    } else if (tickBucket.key > lastKey) {
      // Avoid fabricating phantom regular-session candles when the market is closed/extended-hours
      const isClosedState = CLOSED_MARKET_STATES.has(tick.marketState);
      if (!isClosedState) {
        shouldAppendNewBar = true;
        newBucket = tickBucket;
      } else {
        isStaleForBars = true;
      }
    }
  }

  const nextDayHigh = isNewCalendarDay
    ? Math.max(tick.dayHigh > 0 ? tick.dayHigh : tick.price, tick.price)
    : Math.max(history.meta.regularMarketDayHigh || 0, tick.dayHigh || tick.price, tick.price);
  const nextDayLow = isNewCalendarDay
    ? tick.dayLow > 0
      ? Math.min(tick.dayLow, tick.price)
      : tick.price
    : history.meta.regularMarketDayLow > 0
      ? Math.min(history.meta.regularMarketDayLow, tick.dayLow > 0 ? tick.dayLow : tick.price, tick.price)
      : tick.dayLow > 0
        ? tick.dayLow
        : tick.price;
  const nextMetaVol =
    tick.volume > 0
      ? isNewCalendarDay
        ? tick.volume
        : Math.max(prevCumVol, tick.volume)
      : history.meta.regularMarketVolume;

  const nextMeta = {
    ...history.meta,
    regularMarketPrice: tick.price,
    previousClose: tick.prevClose > 0 ? tick.prevClose : history.meta.previousClose,
    regularMarketDayHigh: nextDayHigh,
    regularMarketDayLow: nextDayLow,
    regularMarketVolume: nextMetaVol,
  };

  if (bars.length === 0) {
    return { ...history, meta: nextMeta, provenance: 'LIVE' };
  }

  // Incremental volume delta since the previous quote snapshot (prevents spiking intraday bars)
  const intradayVolDelta =
    isIntraday && tick.volume > 0 && prevCumVol > 0
      ? isNewCalendarDay || tick.volume < prevCumVol
        ? tick.volume
        : tick.volume - prevCumVol
      : 0;

  const last = bars[bars.length - 1];

  // Append a fresh candle when the timeframe boundary has expired
  if (shouldAppendNewBar && newBucket) {
    const newOpen = tick.price;
    const newHigh =
      interval === '1d' && tick.dayHigh > 0 ? Math.max(newOpen, tick.dayHigh) : newOpen;
    const newLow =
      interval === '1d' && tick.dayLow > 0 ? Math.min(newOpen, tick.dayLow) : newOpen;
    const newVol = isCalendar ? Math.max(0, tick.volume || 0) : Math.max(0, intradayVolDelta);
    const newTri =
      last.adjClose > 0 ? last.totalReturnIndex * (tick.price / last.adjClose) : last.totalReturnIndex;

    const newBar: OHLCVBar = {
      time: newBucket.time,
      timestamp: newBucket.timestamp,
      open: newOpen,
      high: newHigh,
      low: newLow,
      close: tick.price,
      splitAdjClose: tick.price,
      adjClose: tick.price,
      totalReturnIndex: newTri,
      volume: newVol,
      dollarVolume: newVol * tick.price,
    };

    const nextBars = bars.slice();
    nextBars.push(newBar);

    return {
      ...history,
      meta: nextMeta,
      bars: nextBars,
      provenance: 'LIVE',
    };
  }

  // Ignore out-of-order / post-close timestamps for bar mutations so chart ordering stays monotonic
  if (isStaleForBars) {
    if (
      history.meta.regularMarketPrice === nextMeta.regularMarketPrice &&
      history.meta.regularMarketVolume === nextMeta.regularMarketVolume
    ) {
      return history;
    }
    return { ...history, meta: nextMeta, provenance: 'LIVE' };
  }

  const prev = bars.length > 1 ? bars[bars.length - 2] : null;
  const nextClose = tick.price;
  const nextHigh = Math.max(last.high, nextClose, tick.dayHigh > 0 && isCalendar ? tick.dayHigh : nextClose);
  const nextLow = Math.min(last.low, nextClose, tick.dayLow > 0 && isCalendar ? tick.dayLow : nextClose);
  const nextVol = isCalendar && tick.volume > 0
    ? Math.max(last.volume, tick.volume)
    : last.volume + intradayVolDelta;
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

  const updatedLast: OHLCVBar = {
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
