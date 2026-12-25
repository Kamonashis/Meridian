import type { EChartsCoreOption } from 'echarts';

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_OR_SPACE_DATETIME_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

export interface AxisTemporalData {
  /** Comparable UTC epoch milliseconds for each category slot on the axis. */
  axisMs: number[];
  /** True if at least one entry represents an intraday time rather than date-only. */
  hasTime: boolean;
  /** All xAxis indices in the chart whose category length matches `axisMs`. */
  xAxisIndices: number[];
}

/**
 * Parses a date string, ISO/space timestamp, epoch number, or LightweightCharts BusinessDay
 * into UTC epoch milliseconds. Returns `null` for non-temporal labels (e.g. "1m", "Lag 3", "$340").
 */
export function parseTemporalMs(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;

  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    // Heuristic: epoch seconds (< 1e11) vs epoch milliseconds (>= 1e11)
    if (raw < 1e8) return null; // avoid treating small ints like 1..99999999 (strikes, counts, lags) as 1970 dates
    return raw < 1e11 ? raw * 1000 : raw;
  }

  if (typeof raw === 'object' && raw !== null) {
    const bd = raw as { year?: unknown; month?: unknown; day?: unknown };
    if (
      typeof bd.year === 'number' &&
      typeof bd.month === 'number' &&
      typeof bd.day === 'number'
    ) {
      const ms = Date.UTC(bd.year, bd.month - 1, bd.day);
      return Number.isFinite(ms) ? ms : null;
    }
    return null;
  }

  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (DATE_ONLY_RE.test(trimmed)) {
    const ms = Date.parse(`${trimmed}T00:00:00Z`);
    return Number.isFinite(ms) ? ms : null;
  }

  if (ISO_OR_SPACE_DATETIME_RE.test(trimmed)) {
    const iso = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
    const withZone = /Z$|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : `${iso}Z`;
    const ms = Date.parse(withZone);
    return Number.isFinite(ms) ? ms : null;
  }

  return null;
}

/**
 * Returns true when a temporal value carries an intraday hour/minute component.
 */
export function hasTimeComponent(raw: unknown): boolean {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return ISO_OR_SPACE_DATETIME_RE.test(trimmed);
  }
  if (typeof raw === 'number' && raw >= 1e8) {
    const ms = raw < 1e11 ? raw * 1000 : raw;
    return ms % 86_400_000 !== 0;
  }
  return false;
}

function asArray<T>(val: unknown): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? (val as T[]) : [val as T];
}

function unwrapCategoryData(data: unknown[] | undefined): unknown[] {
  if (!data) return [];
  return data.map((item) => {
    if (item && typeof item === 'object' && 'value' in (item as Record<string, unknown>)) {
      return (item as { value: unknown }).value;
    }
    return item;
  });
}

function sampleValidRatio(values: readonly unknown[]): { validCount: number; hasTime: boolean } {
  const len = values.length;
  if (len === 0) return { validCount: 0, hasTime: false };
  let validCount = 0;
  let anyTime = false;
  // Check all entries for modest arrays or evenly sample up to 24 points
  const step = len <= 24 ? 1 : Math.floor(len / 24);
  let checked = 0;
  for (let i = 0; i < len; i += step) {
    checked++;
    const ms = parseTemporalMs(values[i]);
    if (ms !== null) {
      validCount++;
      if (!anyTime && hasTimeComponent(values[i])) anyTime = true;
    }
  }
  return { validCount: checked > 0 ? validCount / checked : 0, hasTime: anyTime };
}

/**
 * Extracts temporal axis metadata from an ECharts option (or explicit `syncTimeValues`).
 * Returns `null` when the chart does not represent a date/time axis (e.g. histograms,
 * QQ plots, ACF/PACF, VBP, strike smiles, or multi-duration bars).
 */
export function extractAxisTemporalData(
  option: EChartsCoreOption | null | undefined,
  explicitValues?: readonly (string | number)[],
  explicitAxisIndices?: readonly number[],
): AxisTemporalData | null {
  const opt = option && typeof option === 'object' ? (option as Record<string, unknown>) : null;
  const xAxes = opt ? asArray<{ type?: string; data?: unknown[] }>(opt.xAxis) : [];

  if (explicitValues && explicitValues.length > 0) {
    const axisMs = explicitValues.map((v) => parseTemporalMs(v) ?? NaN);
    const valid = axisMs.filter(Number.isFinite).length;
    if (valid / explicitValues.length < 0.6) return null;
    const anyTime = explicitValues.some((v) => hasTimeComponent(v));
    const indices =
      explicitAxisIndices && explicitAxisIndices.length > 0
        ? Array.from(explicitAxisIndices)
        : xAxes.length > 0
          ? xAxes
              .map((ax, idx) =>
                (ax?.type ?? 'category') === 'category' && (ax?.data?.length ?? 0) === explicitValues.length
                  ? idx
                  : -1,
              )
              .filter((idx) => idx >= 0)
          : [0];
    return {
      axisMs,
      hasTime: anyTime,
      xAxisIndices: indices.length > 0 ? indices : [0],
    };
  }

  if (xAxes.length === 0) return null;

  // Locate the first category xAxis containing genuine temporal labels
  let primaryIdx = -1;
  let primaryValues: unknown[] = [];
  let anyTime = false;
  for (let i = 0; i < xAxes.length; i++) {
    const ax = xAxes[i];
    if ((ax?.type ?? 'category') !== 'category' || !Array.isArray(ax?.data) || ax.data.length === 0) {
      continue;
    }
    const rawVals = unwrapCategoryData(ax.data);
    const { validCount, hasTime } = sampleValidRatio(rawVals);
    if (validCount >= 0.6) {
      primaryIdx = i;
      primaryValues = rawVals;
      anyTime = hasTime;
      break;
    }
  }

  if (primaryIdx < 0) return null;

  const axisMs = primaryValues.map((v) => parseTemporalMs(v) ?? NaN);
  const matchingIndices = xAxes
    .map((ax, idx) => {
      if ((ax?.type ?? 'category') !== 'category' || !Array.isArray(ax?.data)) return -1;
      return ax.data.length === primaryValues.length ? idx : -1;
    })
    .filter((idx) => idx >= 0);

  return {
    axisMs,
    hasTime: anyTime,
    xAxisIndices: matchingIndices.length > 0 ? matchingIndices : [primaryIdx],
  };
}

function estimateAdaptiveMaxGapMs(axisMs: readonly number[]): number {
  const diffs: number[] = [];
  for (let i = 1; i < axisMs.length; i++) {
    const prev = axisMs[i - 1];
    const curr = axisMs[i];
    if (Number.isFinite(prev) && Number.isFinite(curr) && curr > prev) {
      diffs.push(curr - prev);
    }
  }
  if (diffs.length === 0) return 7 * 86_400_000;
  diffs.sort((a, b) => a - b);
  const median = diffs[Math.floor(diffs.length / 2)];
  return Math.max(median * 2.5, 86_400_000);
}

/**
 * Finds the nearest valid temporal index on `axisMs` to `targetMs`.
 * Returns `-1` when no timestamp is within tolerance.
 */
export function findNearestTemporalIndex(
  targetMs: number,
  axisMs: readonly number[],
  maxGapMs?: number,
): number {
  if (!Number.isFinite(targetMs) || axisMs.length === 0) return -1;

  let bestIdx = -1;
  let bestDiff = Infinity;
  for (let i = 0; i < axisMs.length; i++) {
    const v = axisMs[i];
    if (!Number.isFinite(v)) continue;
    const diff = Math.abs(v - targetMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  if (bestIdx < 0) return -1;

  const tolerance = maxGapMs ?? estimateAdaptiveMaxGapMs(axisMs);
  return bestDiff <= tolerance ? bestIdx : -1;
}

/**
 * Formats UTC epoch milliseconds as a crisp terminal coordinate label.
 */
export function formatCrosshairReadout(epochMs: number, hasTime: boolean): string {
  if (!Number.isFinite(epochMs)) return '';
  const d = new Date(epochMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  if (!hasTime) return `${y}-${m}-${day}`;
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}
