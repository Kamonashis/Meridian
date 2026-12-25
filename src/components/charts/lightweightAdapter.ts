import type { Time, UTCTimestamp } from 'lightweight-charts';

export interface RegimeBand {
  from: Time;
  to: Time;
  color: string;
}

export interface VerticalMarkerLine {
  time: Time;
  color: string;
  label?: string;
  dashed?: boolean;
}

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Converts a date/datetime string from market history into a lightweight-charts Time value.
 * - Daily / weekly / monthly date strings (`YYYY-MM-DD`) stay strings for clean calendar formatting.
 * - Intraday ISO / space-separated timestamps convert to UTC epoch seconds (`UTCTimestamp`).
 */
export function parseBarTime(raw: string): Time | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (DATE_ONLY_RE.test(trimmed)) {
    return trimmed as Time;
  }
  const isoCandidate = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
  const withZone = /Z$|[+-]\d{2}:?\d{2}$/.test(isoCandidate) ? isoCandidate : `${isoCandidate}Z`;
  const ms = Date.parse(withZone);
  if (Number.isFinite(ms)) {
    return Math.floor(ms / 1000) as UTCTimestamp;
  }
  const fallbackMs = Date.parse(trimmed);
  if (Number.isFinite(fallbackMs)) {
    return Math.floor(fallbackMs / 1000) as UTCTimestamp;
  }
  return null;
}

/**
 * Comparable numeric sort key for lightweight-charts Time values.
 */
export function timeSortKey(time: Time): number {
  if (typeof time === 'number') return time;
  if (typeof time === 'string') {
    const ms = Date.parse(`${time}T00:00:00Z`);
    return Number.isFinite(ms) ? ms / 1000 : 0;
  }
  // BusinessDay object { year, month, day }
  return Date.UTC(time.year, time.month - 1, time.day) / 1000;
}

/**
 * Stable string key for comparing / indexing lightweight-charts Time values.
 */
export function timeToKey(time: Time): string {
  if (typeof time === 'number') return `u:${time}`;
  if (typeof time === 'string') return `d:${time}`;
  return `b:${time.year}-${String(time.month).padStart(2, '0')}-${String(time.day).padStart(2, '0')}`;
}

/**
 * Strictly sorts ascending by time and deduplicates colliding timestamps (last value wins),
 * guaranteeing lightweight-charts never throws ordering/duplicate errors.
 */
export function normalizeUniqueTimes<T extends { time: Time }>(points: T[]): T[] {
  if (points.length <= 1) return points.slice();
  const dedup = new Map<number, T>();
  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    dedup.set(timeSortKey(pt.time), pt);
  }
  return Array.from(dedup.entries())
    .sort((a, b) => a[0] - b[0])
    .map((entry) => entry[1]);
}

/**
 * Detects whether a parsed Time array contains intraday UTC timestamps.
 */
export function detectIntraday(times: Time[]): boolean {
  for (let i = 0; i < times.length; i++) {
    if (typeof times[i] === 'number') return true;
  }
  return false;
}

/**
 * Collapses contiguous bar-level regime labels into minimal `{ from, to, color }` bands
 * for 60fps Canvas rendering via the RegimeBandsPrimitive plugin.
 */
export function buildRegimeBands(
  times: Time[],
  regimes: (number | null)[],
  colorForState: (state: number) => string | null,
): RegimeBand[] {
  const len = Math.min(times.length, regimes.length);
  if (len === 0) return [];
  const bands: RegimeBand[] = [];
  let runStart = -1;
  let runState: number | null = null;

  for (let i = 0; i <= len; i++) {
    const st = i < len ? regimes[i] : null;
    if (st !== runState) {
      if (runState !== null && runStart !== -1) {
        const color = colorForState(runState);
        if (color) {
          const endIdx = Math.min(len - 1, i);
          bands.push({
            from: times[runStart],
            to: times[endIdx],
            color,
          });
        }
      }
      runStart = st !== null ? i : -1;
      runState = st;
    }
  }
  return bands;
}

/**
 * Formats a lightweight-charts Time value for compact HUD display.
 */
export function formatLightweightTime(time: Time, isIntraday?: boolean): string {
  if (typeof time === 'string') return time;
  if (typeof time === 'number') {
    const d = new Date(time * 1000);
    if (!Number.isFinite(d.getTime())) return '';
    const iso = d.toISOString();
    return isIntraday !== false ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : iso.slice(0, 10);
  }
  return `${time.year}-${String(time.month).padStart(2, '0')}-${String(time.day).padStart(2, '0')}`;
}

/**
 * Determines whether a live tick update can use O(1) `series.update()` instead of full `setData()`.
 * True when the series length grew by 0 or 1 bar and the leading/previous anchor matches.
 */
export function canIncrementalUpdate(
  prevLength: number,
  prevFirstKey: string | null,
  prevLastKey: string | null,
  nextTimes: Time[],
): boolean {
  if (prevLength === 0 || !prevFirstKey || !prevLastKey || nextTimes.length === 0) return false;
  const diff = nextTimes.length - prevLength;
  if (diff !== 0 && diff !== 1) return false;
  if (timeToKey(nextTimes[0]) !== prevFirstKey) return false;
  const prevTailIdx = diff === 0 ? nextTimes.length - 1 : nextTimes.length - 2;
  if (prevTailIdx < 0) return false;
  return timeToKey(nextTimes[prevTailIdx]) === prevLastKey;
}

/**
 * Converts a finite array of values aligned to `times` into lightweight-charts line/histogram points,
 * skipping null/undefined/NaN entries (or preserving whitespace gaps when `preserveGaps` is true).
 */
export function toLinePoints(
  times: Time[],
  values: (number | null | undefined)[],
  preserveGaps = true,
): { time: Time; value?: number }[] {
  const len = Math.min(times.length, values.length);
  const raw: { time: Time; value?: number }[] = [];
  for (let i = 0; i < len; i++) {
    const v = values[i];
    if (typeof v === 'number' && Number.isFinite(v)) {
      raw.push({ time: times[i], value: v });
    } else if (preserveGaps) {
      raw.push({ time: times[i] });
    }
  }
  return normalizeUniqueTimes(raw);
}

/**
 * Computes a zoomed visible logical range that keeps the latest data point (`dataLength - 1`)
 * fixed at its exact horizontal fractional position within the viewport when visible.
 * If the user has panned completely away from the latest bar, anchors to the visible right edge
 * (`range.to`) to avoid violently jumping off the inspected historical window.
 */
export function computeLatestAnchoredLogicalRange(
  range: { from: number; to: number },
  dataLength: number,
  factor: number,
  minSpan = 8,
): { from: number; to: number } {
  if (
    !Number.isFinite(range.from) ||
    !Number.isFinite(range.to) ||
    !Number.isFinite(factor) ||
    factor <= 0
  ) {
    return range;
  }
  const currentSpan = range.to - range.from;
  if (currentSpan <= 0 || dataLength <= 0) return range;

  const effectiveMin = Math.max(2, Math.min(minSpan, dataLength));
  const effectiveMax = Math.max(effectiveMin, Math.max(dataLength * 1.25 + 6, currentSpan));
  const nextSpan = Math.max(effectiveMin, Math.min(effectiveMax, currentSpan * factor));

  const lastIndex = dataLength - 1;
  const latestVisible = lastIndex >= range.from - 2 && lastIndex <= range.to + 2;
  const anchorIndex = latestVisible ? lastIndex : range.to;
  const anchorFrac = (anchorIndex - range.from) / currentSpan;

  const nextFrom = anchorIndex - anchorFrac * nextSpan;
  const nextTo = nextFrom + nextSpan;

  return { from: nextFrom, to: nextTo };
}

/**
 * Returns true only if at least one point carries a finite numeric value or OHLC close,
 * preventing whitespace-only gap arrays from hiding the chart empty state.
 */
export function hasRenderablePoints(points: readonly unknown[]): boolean {
  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    if (!pt || typeof pt !== 'object') continue;
    const rec = pt as Record<string, unknown>;
    if (typeof rec.close === 'number' && Number.isFinite(rec.close)) return true;
    if (typeof rec.value === 'number' && Number.isFinite(rec.value)) return true;
  }
  return false;
}


