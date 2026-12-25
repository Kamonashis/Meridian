import type { ECharts, EChartsCoreOption } from 'echarts';

export type RgbColor = [number, number, number];

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface LegendSeriesGeometry {
  kind: 'line' | 'points';
  segments: ScreenPoint[][];
  points: ScreenPoint[];
  color: RgbColor;
  seriesIndex: number;
  seriesName: string;
}

export const LEGEND_HIGHLIGHT_SERIES_TYPES = new Set([
  'line',
  'bar',
  'scatter',
  'effectScatter',
]);

export const DEFAULT_GLOW_COLOR: RgbColor = [0.22, 0.74, 0.97];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Adds smooth emphasis/blur state animations and series-level focus dimming
 * to legend-eligible ECharts series without turning on global `animation`
 * (keeping live WebSocket tick patching instantaneous).
 */
export function enhanceLegendHighlightOption<T extends EChartsCoreOption>(option: T): T {
  const opt = option as Record<string, unknown>;
  const existingStateAnim = isPlainObject(opt.stateAnimation) ? opt.stateAnimation : undefined;
  const stateAnimation = {
    duration: 240,
    easing: 'cubicOut',
    ...(existingStateAnim ?? {}),
  };

  const rawSeries = opt.series;
  if (!rawSeries) {
    return { ...option, stateAnimation } as T;
  }

  const enhanceOne = (entry: unknown): unknown => {
    if (!isPlainObject(entry)) return entry;
    const type = typeof entry.type === 'string' ? entry.type : '';
    if (!LEGEND_HIGHLIGHT_SERIES_TYPES.has(type)) return entry;

    const existingEmphasis = isPlainObject(entry.emphasis) ? entry.emphasis : undefined;
    const existingBlur = isPlainObject(entry.blur) ? entry.blur : undefined;

    const emphasis: Record<string, unknown> = {
      focus: 'series',
      blurScope: 'coordinateSystem',
      ...(existingEmphasis ?? {}),
    };

    const existingBlurLine = isPlainObject(existingBlur?.lineStyle)
      ? existingBlur.lineStyle
      : undefined;
    const existingBlurItem = isPlainObject(existingBlur?.itemStyle)
      ? existingBlur.itemStyle
      : undefined;
    const existingBlurArea = isPlainObject(existingBlur?.areaStyle)
      ? existingBlur.areaStyle
      : undefined;

    const blur: Record<string, unknown> = { ...(existingBlur ?? {}) };

    if (type === 'line') {
      blur.lineStyle = { opacity: 0.16, ...(existingBlurLine ?? {}) };
      blur.itemStyle = { opacity: 0.18, ...(existingBlurItem ?? {}) };
      blur.areaStyle = { opacity: 0.06, ...(existingBlurArea ?? {}) };
    } else if (type === 'bar') {
      blur.itemStyle = { opacity: 0.18, ...(existingBlurItem ?? {}) };
    } else {
      blur.itemStyle = { opacity: 0.16, ...(existingBlurItem ?? {}) };
    }

    return {
      ...entry,
      emphasis,
      blur,
    };
  };

  const nextSeries = Array.isArray(rawSeries) ? rawSeries.map(enhanceOne) : enhanceOne(rawSeries);

  return {
    ...option,
    stateAnimation,
    series: nextSeries,
  } as T;
}

/**
 * Extracts a series name from ECharts `highlight`/`downplay` events ONLY when
 * triggered by hovering a legend item (no `dataIndex` on top-level or batch).
 */
export function resolveLegendEventSeriesName(params: unknown): string | null {
  if (!isPlainObject(params)) return null;

  const hasDataIndex = (obj: Record<string, unknown>): boolean =>
    obj.dataIndex !== undefined && obj.dataIndex !== null;
  const hasDataIndexInside = (obj: Record<string, unknown>): boolean =>
    obj.dataIndexInside !== undefined && obj.dataIndexInside !== null;

  if (hasDataIndex(params) || hasDataIndexInside(params)) return null;

  if (typeof params.seriesName === 'string' && params.seriesName.length > 0) {
    return params.seriesName;
  }

  if (Array.isArray(params.batch) && params.batch.length > 0) {
    const first = params.batch[0];
    if (
      isPlainObject(first) &&
      !hasDataIndex(first) &&
      !hasDataIndexInside(first) &&
      typeof first.seriesName === 'string' &&
      first.seriesName.length > 0
    ) {
      return first.seriesName;
    }
  }

  return null;
}

function clamp01(n: number): number {
  if (n <= 0) return 0;
  if (n >= 1) return 1;
  return n;
}

/**
 * Parses hex (`#rgb`, `#rrggbb`, `#rrggbbaa`), `rgb(...)`, `rgba(...)`, or
 * ECharts gradient objects into normalized RGB floats in `[0, 1]`.
 */
export function parseColorToRgb(
  color: unknown,
  fallback: RgbColor = DEFAULT_GLOW_COLOR,
): RgbColor {
  if (isPlainObject(color) && Array.isArray(color.colorStops) && color.colorStops.length > 0) {
    const firstStop = color.colorStops[0];
    if (isPlainObject(firstStop) && typeof firstStop.color === 'string') {
      return parseColorToRgb(firstStop.color, fallback);
    }
    return fallback;
  }

  if (typeof color !== 'string') return fallback;
  const raw = color.trim();
  if (!raw) return fallback;

  if (raw.startsWith('#')) {
    const hex = raw.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return [r / 255, g / 255, b / 255];
      }
      return fallback;
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return [r / 255, g / 255, b / 255];
      }
      return fallback;
    }
    return fallback;
  }

  const rgbMatch = raw.match(
    /^rgba?\(\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)(?:\s*[,/]\s*[0-9.]+%?)?\s*\)$/i,
  );
  if (rgbMatch) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [clamp01(r / 255), clamp01(g / 255), clamp01(b / 255)];
    }
  }

  return fallback;
}

/**
 * Smooth exponential ease step used by the WebGL shader overlay to animate
 * `uFocus` between 0 and 1 at display refresh rate without overshoot.
 */
export function computeFocusEase(
  current: number,
  target: number,
  dtSec: number,
  durationSec = 0.22,
): number {
  const clampedCurrent = clamp01(current);
  const clampedTarget = clamp01(target);
  if (!Number.isFinite(dtSec) || dtSec <= 0) return clampedCurrent;

  const safeDuration = Math.max(durationSec, 0.01);
  const k = 1 - Math.exp((-dtSec * 5.0) / safeDuration);
  const next = clampedCurrent + (clampedTarget - clampedCurrent) * k;
  if (Math.abs(clampedTarget - next) < 0.002) return clampedTarget;
  return clamp01(next);
}

/**
 * Builds a `TRIANGLE_STRIP` vertex buffer for GPU-expanded glowing line ribbons.
 * Each vertex packs 6 floats: `[x, y, nx, ny, side, t]`, where `side` is -1 or +1
 * and `t` is normalized arc-length progress in `[0, 1]`.
 *
 * Disconnected segments are bridged with zero-area degenerate vertices so gaps
 * never produce stray streaks.
 */
export function buildRibbonVertices(segments: ScreenPoint[][]): Float32Array {
  const out: number[] = [];
  let hasPrevSegment = false;

  const pushVert = (x: number, y: number, nx: number, ny: number, side: number, t: number) => {
    out.push(x, y, nx, ny, side, t);
  };

  for (const seg of segments) {
    // Filter consecutive duplicate points so tangents never degenerate to (0, 0).
    const clean: ScreenPoint[] = [];
    for (const pt of seg) {
      if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
      const last = clean[clean.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) > 0.25) {
        clean.push(pt);
      }
    }
    if (clean.length < 2) continue;

    // Cumulative arc length for smooth constant-speed pulse propagation.
    const cumLen: number[] = [0];
    for (let i = 1; i < clean.length; i++) {
      const dx = clean[i].x - clean[i - 1].x;
      const dy = clean[i].y - clean[i - 1].y;
      cumLen.push(cumLen[i - 1] + Math.hypot(dx, dy));
    }
    const totalLen = Math.max(cumLen[cumLen.length - 1], 1);

    for (let i = 0; i < clean.length; i++) {
      const p = clean[i];
      const t = cumLen[i] / totalLen;

      let nx = 0;
      let ny = -1;

      if (i === 0) {
        const dx = clean[1].x - p.x;
        const dy = clean[1].y - p.y;
        const len = Math.hypot(dx, dy) || 1;
        nx = -dy / len;
        ny = dx / len;
      } else if (i === clean.length - 1) {
        const dx = p.x - clean[i - 1].x;
        const dy = p.y - clean[i - 1].y;
        const len = Math.hypot(dx, dy) || 1;
        nx = -dy / len;
        ny = dx / len;
      } else {
        const dx1 = p.x - clean[i - 1].x;
        const dy1 = p.y - clean[i - 1].y;
        const len1 = Math.hypot(dx1, dy1) || 1;
        const n1x = -dy1 / len1;
        const n1y = dx1 / len1;

        const dx2 = clean[i + 1].x - p.x;
        const dy2 = clean[i + 1].y - p.y;
        const len2 = Math.hypot(dx2, dy2) || 1;
        const n2x = -dy2 / len2;
        const n2y = dx2 / len2;

        let mx = n1x + n2x;
        let my = n1y + n2y;
        const mLen = Math.hypot(mx, my);
        if (mLen < 0.001) {
          nx = n1x;
          ny = n1y;
        } else {
          mx /= mLen;
          my /= mLen;
          const dot = mx * n1x + my * n1y;
          const miterScale = Math.min(dot > 0.25 ? 1 / dot : 2.0, 2.0);
          nx = mx * miterScale;
          ny = my * miterScale;
        }
      }

      if (i === 0 && hasPrevSegment) {
        // Repeat previous tail and current head with zero normal to break the strip cleanly.
        const prevLen = out.length;
        const px = out[prevLen - 6];
        const py = out[prevLen - 5];
        pushVert(px, py, 0, 0, 0, 0);
        pushVert(p.x, p.y, 0, 0, 0, t);
      }

      pushVert(p.x, p.y, nx, ny, -1, t);
      pushVert(p.x, p.y, nx, ny, 1, t);
    }

    hasPrevSegment = true;
  }

  return new Float32Array(out);
}

/**
 * Builds a `TRIANGLES` vertex buffer for exact GPU SDF rounded-capsule lines.
 * Each segment emits 6 vertices (2 triangles); each vertex packs 8 floats:
 * `[p0x, p0y, p1x, p1y, uSide, vSide, t0, t1]`.
 *
 * Unlike mitered triangle strips, SDF capsules never spike on sharp financial
 * reversals and join seamlessly when rendered with `MAX` blending.
 */
export function buildCapsuleVertices(segments: ScreenPoint[][]): Float32Array {
  const out: number[] = [];

  for (const seg of segments) {
    const clean: ScreenPoint[] = [];
    for (const pt of seg) {
      if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
      const last = clean[clean.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) > 0.25) {
        clean.push(pt);
      }
    }
    if (clean.length < 2) continue;

    const cumLen: number[] = [0];
    for (let i = 1; i < clean.length; i++) {
      cumLen.push(cumLen[i - 1] + Math.hypot(clean[i].x - clean[i - 1].x, clean[i].y - clean[i - 1].y));
    }
    const totalLen = Math.max(cumLen[cumLen.length - 1], 1);

    for (let i = 0; i < clean.length - 1; i++) {
      const p0 = clean[i];
      const p1 = clean[i + 1];
      const t0 = cumLen[i] / totalLen;
      const t1 = cumLen[i + 1] / totalLen;

      // Triangle 1: (0,-1), (1,-1), (0,1)
      out.push(p0.x, p0.y, p1.x, p1.y, 0, -1, t0, t1);
      out.push(p0.x, p0.y, p1.x, p1.y, 1, -1, t0, t1);
      out.push(p0.x, p0.y, p1.x, p1.y, 0, 1, t0, t1);
      // Triangle 2: (0,1), (1,-1), (1,1)
      out.push(p0.x, p0.y, p1.x, p1.y, 0, 1, t0, t1);
      out.push(p0.x, p0.y, p1.x, p1.y, 1, -1, t0, t1);
      out.push(p0.x, p0.y, p1.x, p1.y, 1, 1, t0, t1);
    }
  }

  return new Float32Array(out);
}

function resolveSeriesColor(
  series: Record<string, unknown>,
  seriesIndex: number,
  palette: unknown,
): RgbColor {
  const lineStyle = isPlainObject(series.lineStyle) ? series.lineStyle : undefined;
  const itemStyle = isPlainObject(series.itemStyle) ? series.itemStyle : undefined;
  const paletteColor =
    Array.isArray(palette) && palette.length > 0
      ? palette[seriesIndex % palette.length]
      : undefined;

  const candidates = [lineStyle?.color, itemStyle?.color, series.color, paletteColor];
  for (const candidate of candidates) {
    if (candidate !== undefined && candidate !== null) {
      const parsed = parseColorToRgb(candidate, [-1, -1, -1]);
      if (parsed[0] >= 0) return parsed;
    }
  }
  return DEFAULT_GLOW_COLOR;
}

function extractNumericCoord(
  datum: unknown,
  index: number,
  isCategoryX: boolean,
): [number | string, number] | null {
  let raw = datum;
  if (isPlainObject(datum) && 'value' in datum) {
    raw = datum.value;
  }

  if (raw === null || raw === undefined) return null;

  if (Array.isArray(raw)) {
    if (raw.length < 2) return null;
    const x = raw[0];
    const y = Number(raw[1]);
    if (x === null || x === undefined || !Number.isFinite(y)) return null;
    return [typeof x === 'number' || typeof x === 'string' ? x : index, y];
  }

  const y = Number(raw);
  if (!Number.isFinite(y)) return null;
  return [isCategoryX ? index : index, y];
}

function downsamplePoints(points: ScreenPoint[], maxPoints: number): ScreenPoint[] {
  if (points.length <= maxPoints || maxPoints < 2) return points;
  const step = (points.length - 1) / (maxPoints - 1);
  const out: ScreenPoint[] = [];
  for (let i = 0; i < maxPoints; i++) {
    out.push(points[Math.min(Math.round(i * step), points.length - 1)]);
  }
  return out;
}

/**
 * Samples screen-space geometry for a legend-hovered series directly from an
 * active ECharts instance so the WebGL shader overlay tracks zooms, pans, and
 * live tick updates precisely.
 */
export function extractLegendSeriesGeometry(
  instance: ECharts | null | undefined,
  seriesName: string,
  maxPoints = 600,
): LegendSeriesGeometry | null {
  if (!instance || !seriesName) return null;
  let option: Record<string, unknown>;
  try {
    option = instance.getOption() as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!option || !Array.isArray(option.series)) return null;

  const seriesIndex = option.series.findIndex(
    (entry) => isPlainObject(entry) && entry.name === seriesName,
  );
  if (seriesIndex < 0) return null;

  const series = option.series[seriesIndex] as Record<string, unknown>;
  const type = typeof series.type === 'string' ? series.type : '';
  if (!LEGEND_HIGHLIGHT_SERIES_TYPES.has(type)) return null;

  const data = Array.isArray(series.data) ? series.data : [];
  if (data.length === 0) return null;

  const xAxisRaw = option.xAxis;
  const xAxisIndex = typeof series.xAxisIndex === 'number' ? series.xAxisIndex : 0;
  const xAxisObj = Array.isArray(xAxisRaw) ? xAxisRaw[xAxisIndex] : xAxisRaw;
  const isCategoryX =
    isPlainObject(xAxisObj) && (!xAxisObj.type || xAxisObj.type === 'category');

  const color = resolveSeriesColor(series, seriesIndex, option.color);

  const segments: ScreenPoint[][] = [];
  const allPoints: ScreenPoint[] = [];
  let currentSeg: ScreenPoint[] = [];

  for (let i = 0; i < data.length; i++) {
    const coord = extractNumericCoord(data[i], i, isCategoryX);
    if (!coord) {
      if (currentSeg.length > 0) {
        segments.push(currentSeg);
        currentSeg = [];
      }
      continue;
    }

    let px: number[] | number | null = null;
    try {
      px = instance.convertToPixel({ seriesIndex }, coord);
    } catch {
      px = null;
    }

    if (
      Array.isArray(px) &&
      px.length >= 2 &&
      Number.isFinite(px[0]) &&
      Number.isFinite(px[1])
    ) {
      const pt = { x: px[0], y: px[1] };
      currentSeg.push(pt);
      allPoints.push(pt);
    } else if (currentSeg.length > 0) {
      segments.push(currentSeg);
      currentSeg = [];
    }
  }
  if (currentSeg.length > 0) {
    segments.push(currentSeg);
  }

  if (allPoints.length === 0) return null;

  const kind: 'line' | 'points' = type === 'line' ? 'line' : 'points';
  if (kind === 'line') {
    const sampledSegments = segments
      .map((seg) => (seg.length > maxPoints ? downsamplePoints(seg, maxPoints) : seg))
      .filter((seg) => seg.length >= 2);
    if (sampledSegments.length === 0) return null;
    return {
      kind: 'line',
      segments: sampledSegments,
      points: allPoints,
      color,
      seriesIndex,
      seriesName,
    };
  }

  return {
    kind: 'points',
    segments: [],
    points: allPoints.length > maxPoints ? downsamplePoints(allPoints, maxPoints) : allPoints,
    color,
    seriesIndex,
    seriesName,
  };
}
