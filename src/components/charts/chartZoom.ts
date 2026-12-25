import type { EChartsCoreOption } from 'echarts';
import type { ThemeMode } from '../../lib/quant/types';

export type ZoomAxisMode = 'xy' | 'x' | 'y';

export interface AxisZoomWindow {
  start?: number;
  end?: number;
  startValue?: number | string;
  endValue?: number | string;
}

export type ChartZoomState = Record<string, AxisZoomWindow>;

type AnyRecord = Record<string, unknown>;

function toArray<T>(val: T | T[] | undefined | null): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val : [val];
}

function clampPct(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(100, v));
}

function sanitizeIdPart(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function isCartesianOption(option: EChartsCoreOption | null | undefined): boolean {
  if (!option || typeof option !== 'object') return false;
  const opt = option as AnyRecord;
  const xAxes = toArray(opt.xAxis);
  const yAxes = toArray(opt.yAxis);
  if (xAxes.length === 0 || yAxes.length === 0) return false;
  const series = toArray(opt.series as AnyRecord | AnyRecord[] | undefined);
  if (series.length === 0) return true;
  const nonCartesianTypes = new Set(['pie', 'radar', 'gauge', 'funnel', 'sankey', 'treemap', 'sunburst', 'graph', 'map']);
  return series.some((s) => {
    const type = (s as AnyRecord)?.type;
    return typeof type !== 'string' || !nonCartesianTypes.has(type);
  });
}

export function buildZoomKey(axis: 'x' | 'y', groupIndex: number): string {
  return `${axis}:${groupIndex}`;
}

export function isZoomWindowModified(win?: AxisZoomWindow): boolean {
  if (!win) return false;
  const hasStart = typeof win.start === 'number' && Number.isFinite(win.start);
  const hasEnd = typeof win.end === 'number' && Number.isFinite(win.end);
  if (hasStart && hasEnd) {
    return win.start! > 0.05 || win.end! < 99.95;
  }
  return win.startValue !== undefined || win.endValue !== undefined;
}

export function isZoomStateActive(state: ChartZoomState): boolean {
  return Object.values(state).some((w) => isZoomWindowModified(w));
}

export type ZoomAnchor = 'center' | 'end';

export function wheelDeltaToZoomFactor(deltaY: number, deltaMode = 0): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return 1;
  const scale = deltaMode === 1 ? 16 : deltaMode === 2 ? 100 : 1;
  const normalized = Math.max(-240, Math.min(240, deltaY * scale));
  return Math.exp(normalized * 0.0022);
}

export function computeScaledWindow(
  current: AxisZoomWindow | undefined,
  factor: number,
  anchor: ZoomAnchor = 'center',
): AxisZoomWindow {
  const curStart = typeof current?.start === 'number' && Number.isFinite(current.start) ? current.start : 0;
  const curEnd = typeof current?.end === 'number' && Number.isFinite(current.end) ? current.end : 100;
  const span = Math.max(1, curEnd - curStart);
  const safeFactor = Number.isFinite(factor) && factor > 0 ? factor : 1;
  const nextSpan = Math.max(2, Math.min(100, span * safeFactor));

  let start: number;
  let end: number;

  if (anchor === 'end') {
    // Keep the latest data point (right edge) fixed when zooming horizontally.
    end = curEnd >= 99.5 ? 100 : curEnd;
    start = end - nextSpan;
    if (start < 0) {
      end = Math.min(100, end - start);
      start = 0;
    }
  } else {
    const center = (curStart + curEnd) / 2;
    start = center - nextSpan / 2;
    end = center + nextSpan / 2;
    if (start < 0) {
      end = Math.min(100, end - start);
      start = 0;
    }
    if (end > 100) {
      start = Math.max(0, start - (end - 100));
      end = 100;
    }
  }

  return {
    start: Number(start.toFixed(3)),
    end: Number(end.toFixed(3)),
  };
}

export function computeSteppedWindow(
  current: AxisZoomWindow | undefined,
  direction: 'in' | 'out',
  anchor: ZoomAnchor = 'center',
): AxisZoomWindow {
  const factor = direction === 'in' ? 0.68 : 1 / 0.68;
  return computeScaledWindow(current, factor, anchor);
}

export function applyZoomStepToState(
  prev: ChartZoomState,
  xGroupCount: number,
  yGroupCount: number,
  mode: ZoomAxisMode,
  direction: 'in' | 'out',
): ChartZoomState {
  const next: ChartZoomState = { ...prev };
  if (mode === 'x' || mode === 'xy') {
    for (let i = 0; i < Math.max(1, xGroupCount); i++) {
      const k = buildZoomKey('x', i);
      next[k] = computeSteppedWindow(prev[k], direction, 'end');
    }
  }
  if (mode === 'y' || mode === 'xy') {
    for (let i = 0; i < Math.max(1, yGroupCount); i++) {
      const k = buildZoomKey('y', i);
      next[k] = computeSteppedWindow(prev[k], direction, 'center');
    }
  }
  return next;
}

/**
 * Group y-axis indices by their owning gridIndex so multi-panel charts
 * (e.g. decomposition subplots) zoom each subplot vertically on its own,
 * while dual-y-axis charts sharing one grid zoom both y-axes together.
 */
export function groupAxisIndicesByGrid(axes: unknown[]): number[][] {
  if (axes.length === 0) return [];
  const groups = new Map<number, number[]>();
  axes.forEach((ax, idx) => {
    const rec = (ax && typeof ax === 'object') ? (ax as AnyRecord) : {};
    const gridIdx = typeof rec.gridIndex === 'number' ? rec.gridIndex : 0;
    const arr = groups.get(gridIdx);
    if (arr) arr.push(idx);
    else groups.set(gridIdx, [idx]);
  });
  return Array.from(groups.entries())
    .sort((a, b) => a[0] - b[0])
    .map((entry) => entry[1]);
}

/**
 * Extract live zoom windows from an ECharts `getOption().dataZoom` array,
 * keyed by our canonical `x:<groupIdx>` / `y:<groupIdx>` keys.
 */
export function extractZoomStateFromOption(
  dataZoomList: unknown,
  fallbackIdPrefix?: string,
): ChartZoomState {
  const list = toArray(dataZoomList as AnyRecord | AnyRecord[] | undefined);
  const next: ChartZoomState = {};

  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const dz = raw as AnyRecord;
    const id = typeof dz.id === 'string' ? dz.id : '';

    let key: string | null = null;
    if (id.startsWith('mq_x_')) {
      const match = id.match(/_g(\d+)$/);
      key = buildZoomKey('x', match ? Number(match[1]) : 0);
    } else if (id.startsWith('mq_y_')) {
      const match = id.match(/_g(\d+)$/);
      key = buildZoomKey('y', match ? Number(match[1]) : 0);
    } else if (!fallbackIdPrefix || !id.includes(fallbackIdPrefix)) {
      const hasY = dz.yAxisIndex !== undefined;
      const hasX = dz.xAxisIndex !== undefined;
      if (hasY && !hasX) {
        const idxArr = toArray(dz.yAxisIndex as number | number[]);
        key = buildZoomKey('y', typeof idxArr[0] === 'number' ? idxArr[0] : 0);
      } else {
        key = buildZoomKey('x', 0);
      }
    }

    if (!key) continue;
    const start = typeof dz.start === 'number' && Number.isFinite(dz.start) ? clampPct(dz.start) : undefined;
    const end = typeof dz.end === 'number' && Number.isFinite(dz.end) ? clampPct(dz.end) : undefined;
    const startValue =
      typeof dz.startValue === 'number' || typeof dz.startValue === 'string'
        ? dz.startValue
        : undefined;
    const endValue =
      typeof dz.endValue === 'number' || typeof dz.endValue === 'string'
        ? dz.endValue
        : undefined;

    if (start === undefined && end === undefined && startValue === undefined && endValue === undefined) {
      continue;
    }

    const win: AxisZoomWindow = {};
    if (start !== undefined) win.start = start;
    if (end !== undefined) win.end = end;
    if (startValue !== undefined) win.startValue = startValue;
    if (endValue !== undefined) win.endValue = endValue;

    // Prefer percentage window when available so streaming updates keep range valid cleanly
    next[key] = win;
  }

  return next;
}

export interface EnhanceZoomOptions {
  chartId: string;
  zoomMode: ZoomAxisMode;
  savedZoom: ChartZoomState;
  theme: ThemeMode;
  showSliders: boolean;
  /** Disable ECharts native cursor-centered X mousewheel zoom so an external anchored handler controls it. */
  anchorLatestOnWheel?: boolean;
}

export interface EnhancedZoomResult {
  option: EChartsCoreOption;
  xGroupCount: number;
  yGroupCount: number;
  isCartesian: boolean;
  xInsideZoomIds: string[];
}

/**
 * Pure option transformer that equips any cartesian ECharts option with:
 * - Horizontal + vertical inside zoom (controlled by `zoomMode`: 'xy' | 'x' | 'y')
 * - Optional compact X and Y slider handles
 * - Preserved per-axis zoom windows across live WebSocket tick updates
 * - Unique Y-axis dataZoom ids so `echarts.connect` never leaks Y-zoom across charts
 */
export function buildZoomEnhancedOption(
  rawOption: EChartsCoreOption,
  opts: EnhanceZoomOptions,
): EnhancedZoomResult {
  if (!isCartesianOption(rawOption)) {
    return { option: rawOption, xGroupCount: 0, yGroupCount: 0, isCartesian: false, xInsideZoomIds: [] };
  }

  const opt = rawOption as AnyRecord;
  const xAxes = toArray(opt.xAxis);
  const yAxes = toArray(opt.yAxis);
  const allXIndices = xAxes.map((_, i) => i);
  const yGridGroups = groupAxisIndicesByGrid(yAxes);
  const safeId = sanitizeIdPart(opts.chartId);

  const allowX = opts.zoomMode === 'x' || opts.zoomMode === 'xy';
  const allowY = opts.zoomMode === 'y' || opts.zoomMode === 'xy';
  const allowNativeXWheel = allowX && !opts.anchorLatestOnWheel;
  const xInsideZoomIds: string[] = [];

  const existingDZ = toArray(opt.dataZoom as AnyRecord | AnyRecord[] | undefined);
  const hasExistingXSlider = existingDZ.some(
    (d) => d?.type === 'slider' && d?.yAxisIndex === undefined,
  );
  const hasExistingYSlider = existingDZ.some(
    (d) => d?.type === 'slider' && d?.yAxisIndex !== undefined,
  );

  const xKey = buildZoomKey('x', 0);
  const savedX = opts.savedZoom[xKey];
  const hasSavedX = isZoomWindowModified(savedX);

  const sliderBorder = opts.theme === 'dark' ? '#1c2029' : '#e2e5ec';
  const sliderFiller = opts.theme === 'dark' ? 'rgba(229, 160, 13, 0.16)' : 'rgba(180, 105, 14, 0.14)';
  const sliderHandle = opts.theme === 'dark' ? '#8e98a8' : '#4e5869';
  const sliderText = opts.theme === 'dark' ? '#596273' : '#7e889b';

  const nextDataZoom: AnyRecord[] = [];
  let attachedXInside = false;

  // Normalize & preserve incoming dataZoom components without letting them reset saved zoom
  for (let i = 0; i < existingDZ.length; i++) {
    const raw = existingDZ[i];
    if (!raw || typeof raw !== 'object') continue;
    const isY = raw.yAxisIndex !== undefined && raw.xAxisIndex === undefined;
    const clone: AnyRecord = { ...raw };

    if (!isY) {
      // Preserve X zoom window across WebSocket updates
      if (hasSavedX && savedX) {
        delete clone.startValue;
        delete clone.endValue;
        clone.start = savedX.start ?? 0;
        clone.end = savedX.end ?? 100;
      }
      if (clone.type === 'inside') {
        const dzId = typeof clone.id === 'string' ? clone.id : `mq_x_in_${safeId}_g0`;
        clone.id = dzId;
        xInsideZoomIds.push(dzId);
        if (!clone.xAxisIndex && allXIndices.length > 0) {
          clone.xAxisIndex = allXIndices;
        }
        clone.zoomOnMouseWheel = allowNativeXWheel;
        clone.moveOnMouseMove = allowX;
        clone.moveOnMouseWheel = false;
        clone.preventDefaultMouseMove = false;
        attachedXInside = true;
      }
    } else {
      const yIdxArr = toArray(clone.yAxisIndex as number | number[]);
      const yGroupIdx = Math.max(0, typeof yIdxArr[0] === 'number' ? yIdxArr[0] : 0);
      const yKey = buildZoomKey('y', yGroupIdx);
      const savedY = opts.savedZoom[yKey];
      if (isZoomWindowModified(savedY) && savedY) {
        delete clone.startValue;
        delete clone.endValue;
        clone.start = savedY.start ?? 0;
        clone.end = savedY.end ?? 100;
      }
      clone.filterMode = 'none';
      if (clone.type === 'inside') {
        clone.zoomOnMouseWheel = allowY;
        clone.moveOnMouseMove = allowY;
        clone.moveOnMouseWheel = false;
        clone.preventDefaultMouseMove = false;
      }
    }

    nextDataZoom.push(clone);
  }

  // Ensure horizontal inside zoom exists covering all xAxes
  if (!attachedXInside && allXIndices.length > 0) {
    const dzId = `mq_x_in_${safeId}_g0`;
    xInsideZoomIds.push(dzId);
    nextDataZoom.push({
      id: dzId,
      type: 'inside',
      xAxisIndex: allXIndices,
      start: hasSavedX && savedX ? (savedX.start ?? 0) : 0,
      end: hasSavedX && savedX ? (savedX.end ?? 100) : 100,
      zoomOnMouseWheel: allowNativeXWheel,
      moveOnMouseMove: allowX,
      moveOnMouseWheel: false,
      preventDefaultMouseMove: false,
      filterMode: 'filter',
    });
  }

  // Ensure vertical inside zoom exists per grid (unique IDs prevent Y-sync leakage in syncGroup)
  yGridGroups.forEach((indices, groupIdx) => {
    const alreadyExists = nextDataZoom.some(
      (d) =>
        d.type === 'inside' &&
        d.yAxisIndex !== undefined &&
        toArray(d.yAxisIndex as number | number[]).some((n) => indices.includes(n)),
    );
    if (alreadyExists) return;

    const yKey = buildZoomKey('y', groupIdx);
    const savedY = opts.savedZoom[yKey];
    const hasSavedY = isZoomWindowModified(savedY);

    nextDataZoom.push({
      id: `mq_y_in_${safeId}_g${groupIdx}`,
      type: 'inside',
      orient: 'vertical',
      yAxisIndex: indices.length === 1 ? indices[0] : indices,
      start: hasSavedY && savedY ? (savedY.start ?? 0) : 0,
      end: hasSavedY && savedY ? (savedY.end ?? 100) : 100,
      zoomOnMouseWheel: allowY,
      moveOnMouseMove: allowY,
      moveOnMouseWheel: false,
      preventDefaultMouseMove: false,
      filterMode: 'none',
    });
  });

  // Optional compact horizontal + vertical sliders
  if (opts.showSliders) {
    if (!hasExistingXSlider && allXIndices.length > 0) {
      nextDataZoom.push({
        id: `mq_x_sl_${safeId}_g0`,
        type: 'slider',
        orient: 'horizontal',
        xAxisIndex: allXIndices,
        start: hasSavedX && savedX ? (savedX.start ?? 0) : 0,
        end: hasSavedX && savedX ? (savedX.end ?? 100) : 100,
        height: 12,
        bottom: 4,
        left: 26,
        right: 26,
        borderColor: sliderBorder,
        backgroundColor: 'transparent',
        fillerColor: sliderFiller,
        handleSize: '120%',
        handleStyle: { color: sliderHandle, borderColor: sliderHandle },
        moveHandleSize: 0,
        showDataShadow: false,
        showDetail: false,
        textStyle: { color: sliderText, fontSize: 9 },
        filterMode: 'filter',
      });
    }

    if (!hasExistingYSlider && yGridGroups.length > 0) {
      // Primary vertical slider for grid 0 (or all single-grid yAxes)
      const primaryYIndices = yGridGroups[0];
      const yKey0 = buildZoomKey('y', 0);
      const savedY0 = opts.savedZoom[yKey0];
      const hasSavedY0 = isZoomWindowModified(savedY0);

      nextDataZoom.push({
        id: `mq_y_sl_${safeId}_g0`,
        type: 'slider',
        orient: 'vertical',
        yAxisIndex: primaryYIndices.length === 1 ? primaryYIndices[0] : primaryYIndices,
        start: hasSavedY0 && savedY0 ? (savedY0.start ?? 0) : 0,
        end: hasSavedY0 && savedY0 ? (savedY0.end ?? 100) : 100,
        width: 12,
        left: 3,
        top: 26,
        bottom: 26,
        borderColor: sliderBorder,
        backgroundColor: 'transparent',
        fillerColor: sliderFiller,
        handleSize: '120%',
        handleStyle: { color: sliderHandle, borderColor: sliderHandle },
        moveHandleSize: 0,
        showDataShadow: false,
        showDetail: false,
        textStyle: { color: sliderText, fontSize: 9 },
        filterMode: 'none',
      });
    }
  }

  // Ensure horizontal/vertical zoom sliders never overlap narrow plot margins
  let nextGrid = opt.grid;
  if (opts.showSliders && opt.grid) {
    if (Array.isArray(opt.grid)) {
      const gridArr = opt.grid;
      nextGrid = gridArr.map((g, idx) => {
        if (!g || typeof g !== 'object') return g;
        const gr = g as AnyRecord;
        const patch: AnyRecord = { ...gr };
        if (typeof gr.left === 'number' && gr.left < 26) patch.left = 26;
        if (idx === gridArr.length - 1 && typeof gr.bottom === 'number' && gr.bottom < 30) patch.bottom = 30;
        return patch;
      });
    } else if (typeof opt.grid === 'object') {
      const gr = opt.grid as AnyRecord;
      const patch: AnyRecord = { ...gr };
      if (!hasExistingYSlider && typeof gr.left === 'number' && gr.left < 26) patch.left = 26;
      if (!hasExistingXSlider && typeof gr.bottom === 'number' && gr.bottom < 30) patch.bottom = 30;
      nextGrid = patch;
    }
  }

  return {
    option: {
      ...opt,
      ...(nextGrid !== undefined ? { grid: nextGrid } : {}),
      dataZoom: nextDataZoom,
    } as EChartsCoreOption,
    xGroupCount: 1,
    yGroupCount: yGridGroups.length,
    isCartesian: true,
    xInsideZoomIds,
  };
}
