import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AreaSeries,
  BarSeries,
  BaselineSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type AreaData,
  type BarData,
  type BaselineData,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type LineData,
  type LineWidth,
  type PriceFormat,
  type SeriesMarker,
  type SeriesType,
  type Time,
  type WhitespaceData,
} from 'lightweight-charts';
import { Maximize2, Minimize2, Minus, Plus, RotateCcw } from 'lucide-react';
import type { ThemeMode } from '../../lib/quant/types';
import { TERMINAL_MONO_STACK, TERMINAL_TOKENS } from '../../lib/charts/terminal-theme';
import { useChartRegistry } from '../../providers/ChartRegistryProvider';
import { useCrosshairSync } from '../../providers/CrosshairSyncProvider';
import {
  clearLightweightZoom,
  computeSavedBarZoom,
  getLightweightZoom,
  restoreLogicalRangeFromBarZoom,
  saveLightweightZoom,
  subscribeZoomScopeReset,
} from './zoomPersistence';
import {
  canIncrementalUpdate,
  computeLatestAnchoredLogicalRange,
  detectIntraday,
  formatLightweightTime,
  hasRenderablePoints,
  timeSortKey,
  timeToKey,
  type RegimeBand,
  type VerticalMarkerLine,
} from './lightweightAdapter';
import { wheelDeltaToZoomFactor } from './chartZoom';
import {
  broadcastCrosshairTime,
  broadcastLogicalRange,
  registerSyncParticipant,
} from './lightweightSync';
import { RegimeBandsPrimitive } from './RegimeBandsPrimitive';

export interface LightweightPriceLineDef {
  price: number;
  title?: string;
  color: string;
  lineWidth?: LineWidth;
  lineStyle?: LineStyle;
  axisLabelVisible?: boolean;
}

interface BaseSeriesDef {
  id: string;
  label: string;
  priceScaleId?: 'right' | 'left';
  priceFormat?: PriceFormat;
  valueFormatter?: (value: number) => string;
  ohlcFormatter?: (bar: CandlestickData<Time> | BarData<Time>) => string;
  priceLines?: LightweightPriceLineDef[];
  markers?: SeriesMarker<Time>[];
  legendColor?: string;
  showInLegend?: boolean;
  lastValueVisible?: boolean;
  priceLineVisible?: boolean;
  hiddenByDefault?: boolean;
}

export interface LightweightCandlestickSeriesDef extends BaseSeriesDef {
  kind: 'candlestick';
  data: CandlestickData<Time>[];
  upColor: string;
  downColor: string;
  borderUpColor?: string;
  borderDownColor?: string;
  wickUpColor?: string;
  wickDownColor?: string;
}

export interface LightweightBarSeriesDef extends BaseSeriesDef {
  kind: 'bar';
  data: BarData<Time>[];
  upColor: string;
  downColor: string;
  openVisible?: boolean;
  thinBars?: boolean;
}

export interface LightweightLineSeriesDef extends BaseSeriesDef {
  kind: 'line';
  data: (LineData<Time> | WhitespaceData<Time>)[];
  color: string;
  lineWidth?: LineWidth;
  lineStyle?: LineStyle;
}

export interface LightweightAreaSeriesDef extends BaseSeriesDef {
  kind: 'area';
  data: (AreaData<Time> | WhitespaceData<Time>)[];
  lineColor: string;
  topColor: string;
  bottomColor: string;
  lineWidth?: LineWidth;
  lineStyle?: LineStyle;
}

export interface LightweightBaselineSeriesDef extends BaseSeriesDef {
  kind: 'baseline';
  data: (BaselineData<Time> | WhitespaceData<Time>)[];
  baseValue: number;
  topLineColor: string;
  topFillColor1: string;
  topFillColor2: string;
  bottomLineColor: string;
  bottomFillColor1: string;
  bottomFillColor2: string;
  lineWidth?: LineWidth;
  lineStyle?: LineStyle;
}

export interface LightweightHistogramSeriesDef extends BaseSeriesDef {
  kind: 'histogram';
  data: (HistogramData<Time> | WhitespaceData<Time>)[];
  color?: string;
  base?: number;
}

export type LightweightSeriesDef =
  | LightweightCandlestickSeriesDef
  | LightweightBarSeriesDef
  | LightweightLineSeriesDef
  | LightweightAreaSeriesDef
  | LightweightBaselineSeriesDef
  | LightweightHistogramSeriesDef;

export interface LightweightChartProps {
  series: LightweightSeriesDef[];
  height?: number;
  theme?: ThemeMode;
  syncGroup?: string | false;
  /** Stable dataset identity (e.g. `${symbol}|${interval}|${range}`). Zoom resets only when this changes. */
  dataKey?: string;
  regimeBands?: RegimeBand[];
  verticalLines?: VerticalMarkerLine[];
  showLegend?: boolean;
  leftAxisVisible?: boolean;
  rightAxisVisible?: boolean;
  leftAxisLabel?: string;
  rightAxisLabel?: string;
  leftScaleMargins?: { top: number; bottom: number };
  rightScaleMargins?: { top: number; bottom: number };
  crosshairSubtext?: (time: Time) => string | null;
  emptyMessage?: string;
  chartId?: string;
  exportTitle?: string;
  testId?: string;
  className?: string;
  id?: string;
}

interface SeriesTrack {
  api: ISeriesApi<SeriesType>;
  kind: LightweightSeriesDef['kind'];
  priceLines: IPriceLine[];
  markersPlugin: ISeriesMarkersPluginApi<Time> | null;
  prevLen: number;
  prevFirstKey: string | null;
  prevLastKey: string | null;
}

function readDocumentTheme(): ThemeMode {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

function formatSeriesDatum(def: LightweightSeriesDef, raw: unknown): string {
  if (!raw || typeof raw !== 'object') return '—';
  const item = raw as Record<string, unknown>;
  if ((def.kind === 'candlestick' || def.kind === 'bar') && typeof item.close === 'number') {
    if (def.ohlcFormatter) return def.ohlcFormatter(item as unknown as CandlestickData<Time>);
    const o = typeof item.open === 'number' ? item.open.toFixed(2) : '—';
    const h = typeof item.high === 'number' ? item.high.toFixed(2) : '—';
    const l = typeof item.low === 'number' ? item.low.toFixed(2) : '—';
    const c = item.close.toFixed(2);
    return `O ${o} H ${h} L ${l} C ${c}`;
  }
  const v = item.value;
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  if (def.valueFormatter) return def.valueFormatter(v);
  const abs = Math.abs(v);
  if (abs >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (abs >= 1) return v.toFixed(2);
  return v.toFixed(4);
}

function getLatestDatum(def: LightweightSeriesDef): unknown {
  for (let i = def.data.length - 1; i >= 0; i--) {
    const pt = def.data[i] as unknown as Record<string, unknown>;
    if (typeof pt.close === 'number' || typeof pt.value === 'number') return pt;
  }
  return null;
}

function extractNumericValue(raw: unknown): number | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const item = raw as Record<string, unknown>;
  if (typeof item.close === 'number' && Number.isFinite(item.close)) return item.close;
  if (typeof item.value === 'number' && Number.isFinite(item.value)) return item.value;
  return undefined;
}

function seriesSwatchColor(def: LightweightSeriesDef): string {
  if (def.legendColor) return def.legendColor;
  switch (def.kind) {
    case 'candlestick':
    case 'bar':
      return def.upColor;
    case 'line':
      return def.color;
    case 'area':
      return def.lineColor;
    case 'baseline':
      return def.topLineColor;
    case 'histogram':
      return def.color ?? '#12B886';
  }
}

function buildChartOptions(
  theme: ThemeMode,
  isIntraday: boolean,
  leftAxisVisible: boolean,
  rightAxisVisible: boolean,
  leftScaleMargins?: { top: number; bottom: number },
  rightScaleMargins?: { top: number; bottom: number },
) {
  const t = TERMINAL_TOKENS[theme];
  return {
    layout: {
      background: { type: ColorType.Solid as const, color: 'transparent' },
      textColor: t.textSecondary,
      fontFamily: TERMINAL_MONO_STACK,
      fontSize: 10,
      attributionLogo: false,
    },
    grid: {
      vertLines: { color: t.splitLine, style: LineStyle.Dotted },
      horzLines: { color: t.splitLine, style: LineStyle.Dotted },
    },
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: {
        color: t.crosshair,
        width: 1 as LineWidth,
        style: LineStyle.Dashed,
        labelBackgroundColor: t.bgActive,
      },
      horzLine: {
        color: t.crosshair,
        width: 1 as LineWidth,
        style: LineStyle.Dashed,
        labelBackgroundColor: t.bgActive,
      },
    },
    rightPriceScale: {
      visible: rightAxisVisible,
      borderVisible: false,
      scaleMargins: rightScaleMargins ?? { top: 0.1, bottom: 0.08 },
      entireTextOnly: false,
    },
    leftPriceScale: {
      visible: leftAxisVisible,
      borderVisible: false,
      scaleMargins: leftScaleMargins ?? { top: 0.1, bottom: 0.08 },
      entireTextOnly: false,
    },
    timeScale: {
      borderVisible: false,
      timeVisible: isIntraday,
      secondsVisible: false,
      rightOffset: 3,
      barSpacing: isIntraday ? 5 : 6,
      minBarSpacing: 0.5,
      fixLeftEdge: false,
      fixRightEdge: false,
      rightBarStaysOnScroll: true,
      shiftVisibleRangeOnNewBar: true,
    },
    handleScroll: {
      mouseWheel: true,
      pressedMouseMove: true,
      horzTouchDrag: true,
      vertTouchDrag: true,
    },
    handleScale: {
      axisPressedMouseMove: { time: true, price: true },
      mouseWheel: false,
      pinch: true,
    },
    kineticScroll: {
      mouse: false,
      touch: true,
    },
  };
}

function createTypedSeries(chart: IChartApi, def: LightweightSeriesDef, visible: boolean): ISeriesApi<SeriesType> {
  const scaleId = def.priceScaleId ?? 'right';
  const common = {
    priceScaleId: scaleId,
    visible,
    lastValueVisible: def.lastValueVisible ?? true,
    priceLineVisible: def.priceLineVisible ?? false,
    ...(def.priceFormat ? { priceFormat: def.priceFormat } : {}),
  };

  switch (def.kind) {
    case 'candlestick':
      return chart.addSeries(CandlestickSeries, {
        ...common,
        upColor: def.upColor,
        downColor: def.downColor,
        borderUpColor: def.borderUpColor ?? def.upColor,
        borderDownColor: def.borderDownColor ?? def.downColor,
        wickUpColor: def.wickUpColor ?? def.upColor,
        wickDownColor: def.wickDownColor ?? def.downColor,
      });
    case 'bar':
      return chart.addSeries(BarSeries, {
        ...common,
        upColor: def.upColor,
        downColor: def.downColor,
        openVisible: def.openVisible ?? true,
        thinBars: def.thinBars ?? false,
      });
    case 'line':
      return chart.addSeries(LineSeries, {
        ...common,
        color: def.color,
        lineWidth: def.lineWidth ?? (2 as LineWidth),
        lineStyle: def.lineStyle ?? LineStyle.Solid,
        crosshairMarkerVisible: true,
        crosshairMarkerRadius: 3,
      });
    case 'area':
      return chart.addSeries(AreaSeries, {
        ...common,
        lineColor: def.lineColor,
        topColor: def.topColor,
        bottomColor: def.bottomColor,
        lineWidth: def.lineWidth ?? (2 as LineWidth),
        lineStyle: def.lineStyle ?? LineStyle.Solid,
        crosshairMarkerVisible: true,
        crosshairMarkerRadius: 3,
      });
    case 'baseline':
      return chart.addSeries(BaselineSeries, {
        ...common,
        baseValue: { type: 'price', price: def.baseValue },
        topLineColor: def.topLineColor,
        topFillColor1: def.topFillColor1,
        topFillColor2: def.topFillColor2,
        bottomLineColor: def.bottomLineColor,
        bottomFillColor1: def.bottomFillColor1,
        bottomFillColor2: def.bottomFillColor2,
        lineWidth: def.lineWidth ?? (2 as LineWidth),
        lineStyle: def.lineStyle ?? LineStyle.Solid,
      });
    case 'histogram':
      return chart.addSeries(HistogramSeries, {
        ...common,
        ...(def.color ? { color: def.color } : {}),
        ...(typeof def.base === 'number' ? { base: def.base } : {}),
      });
  }
}

function updateSeriesStyling(api: ISeriesApi<SeriesType>, def: LightweightSeriesDef, visible: boolean): void {
  const scaleId = def.priceScaleId ?? 'right';
  const common = {
    priceScaleId: scaleId,
    visible,
    lastValueVisible: def.lastValueVisible ?? true,
    priceLineVisible: def.priceLineVisible ?? false,
    ...(def.priceFormat ? { priceFormat: def.priceFormat } : {}),
  };

  switch (def.kind) {
    case 'candlestick':
      api.applyOptions({
        ...common,
        upColor: def.upColor,
        downColor: def.downColor,
        borderUpColor: def.borderUpColor ?? def.upColor,
        borderDownColor: def.borderDownColor ?? def.downColor,
        wickUpColor: def.wickUpColor ?? def.upColor,
        wickDownColor: def.wickDownColor ?? def.downColor,
      });
      break;
    case 'bar':
      api.applyOptions({
        ...common,
        upColor: def.upColor,
        downColor: def.downColor,
        openVisible: def.openVisible ?? true,
        thinBars: def.thinBars ?? false,
      });
      break;
    case 'line':
      api.applyOptions({
        ...common,
        color: def.color,
        lineWidth: def.lineWidth ?? (2 as LineWidth),
        lineStyle: def.lineStyle ?? LineStyle.Solid,
      });
      break;
    case 'area':
      api.applyOptions({
        ...common,
        lineColor: def.lineColor,
        topColor: def.topColor,
        bottomColor: def.bottomColor,
        lineWidth: def.lineWidth ?? (2 as LineWidth),
        lineStyle: def.lineStyle ?? LineStyle.Solid,
      });
      break;
    case 'baseline':
      api.applyOptions({
        ...common,
        baseValue: { type: 'price', price: def.baseValue },
        topLineColor: def.topLineColor,
        topFillColor1: def.topFillColor1,
        topFillColor2: def.topFillColor2,
        bottomLineColor: def.bottomLineColor,
        bottomFillColor1: def.bottomFillColor1,
        bottomFillColor2: def.bottomFillColor2,
        lineWidth: def.lineWidth ?? (2 as LineWidth),
        lineStyle: def.lineStyle ?? LineStyle.Solid,
      });
      break;
    case 'histogram':
      api.applyOptions({
        ...common,
        ...(def.color ? { color: def.color } : {}),
        ...(typeof def.base === 'number' ? { base: def.base } : {}),
      });
      break;
  }
}

/**
 * High-performance TradingView lightweight-charts v5 wrapper calibrated for the terminal:
 * - Hardware-accelerated Canvas2D rendering with 60fps crosshair scrubbing (zero React re-render per move)
 * - O(1) incremental live WebSocket tick updates via `series.update()`
 * - Persistent horizontal & vertical zoom/pan across live ticks
 * - Native Canvas background regime bands & structural break vertical lines
 * - Crosshair + logical-range sync across sibling charts in `syncGroup`
 * - Inline fullscreen expansion (Esc to exit) & PDF export screenshot capture
 */
export const LightweightChart: React.FC<LightweightChartProps> = ({
  series,
  height = 280,
  theme: explicitTheme,
  syncGroup = false,
  dataKey,
  regimeBands,
  verticalLines,
  showLegend = true,
  leftAxisVisible,
  rightAxisVisible,
  leftAxisLabel,
  rightAxisLabel,
  leftScaleMargins,
  rightScaleMargins,
  crosshairSubtext,
  emptyMessage,
  chartId,
  exportTitle,
  testId,
  className = '',
  id,
}) => {
  const reactId = useId();
  const resolvedId = chartId || id || testId || reactId;
  const registry = useChartRegistry();
  const crosshairSync = useCrosshairSync();

  const [docTheme, setDocTheme] = useState<ThemeMode>(readDocumentTheme);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => {
    const init = new Set<string>();
    for (const s of series) {
      if (s.hiddenByDefault) init.add(s.id);
    }
    return init;
  });

  const activeTheme = explicitTheme ?? docTheme;
  const t = TERMINAL_TOKENS[activeTheme];
  const resolvedTitle = exportTitle || (testId ? testId.replace(/-chart$/i, '').replace(/[-_]+/g, ' ').toUpperCase() : 'Chart');

  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const tracksRef = useRef<Map<string, SeriesTrack>>(new Map());
  const primitiveRef = useRef<RegimeBandsPrimitive | null>(null);
  const primitiveSeriesIdRef = useRef<string | null>(null);
  const seriesRef = useRef<LightweightSeriesDef[]>(series);
  const crosshairSubtextRef = useRef(crosshairSubtext);
  const activeThemeRef = useRef(activeTheme);
  const isIntradayRef = useRef(false);
  const hudTimeRef = useRef<HTMLSpanElement | null>(null);
  const hudSubRef = useRef<HTMLSpanElement | null>(null);
  const hudValRefs = useRef<Map<string, HTMLSpanElement>>(new Map());
  const valueLookupRef = useRef<Map<string, number>>(new Map());
  const axisTimesRef = useRef<Time[]>([]);
  const axisMsRef = useRef<number[]>([]);
  const lastDataKeyRef = useRef<string | undefined>(undefined);
  const hasFittedRef = useRef(false);
  const hasSizedRef = useRef(false);
  const isUserZoomedRef = useRef(false);
  const suppressZoomMarkRef = useRef(false);

  seriesRef.current = series;
  crosshairSubtextRef.current = crosshairSubtext;
  activeThemeRef.current = activeTheme;

  const hasLeftSeries = useMemo(
    () => leftAxisVisible ?? series.some((s) => s.priceScaleId === 'left'),
    [leftAxisVisible, series],
  );
  const hasRightSeries = useMemo(
    () => rightAxisVisible ?? series.some((s) => (s.priceScaleId ?? 'right') === 'right'),
    [rightAxisVisible, series],
  );

  const isIntraday = useMemo(() => {
    for (const s of series) {
      if (s.data.length > 0) {
        return detectIntraday(s.data.map((d) => d.time));
      }
    }
    return false;
  }, [series]);
  isIntradayRef.current = isIntraday;

  const hasData = useMemo(() => series.some((s) => hasRenderablePoints(s.data)), [series]);

  // Track `<html class="dark">` dynamically if no explicit theme override
  useEffect(() => {
    if (explicitTheme) return;
    const obs = new MutationObserver(() => setDocTheme(readDocumentTheme()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, [explicitTheme]);

  // Escape key closes fullscreen
  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFullscreen]);

  const updateHudFromLatest = useCallback(() => {
    const list = seriesRef.current;
    if (hudTimeRef.current) hudTimeRef.current.textContent = '';
    if (hudSubRef.current) hudSubRef.current.textContent = '';
    for (const s of list) {
      const el = hudValRefs.current.get(s.id);
      if (el) el.textContent = formatSeriesDatum(s, getLatestDatum(s));
    }
  }, []);

  // Initialize lightweight-charts instance once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(
      el,
      buildChartOptions(activeThemeRef.current, isIntraday, hasLeftSeries, hasRightSeries, leftScaleMargins, rightScaleMargins),
    );
    chartRef.current = chart;
    primitiveRef.current = new RegimeBandsPrimitive();
    primitiveSeriesIdRef.current = null;
    tracksRef.current.clear();
    hasFittedRef.current = false;
    isUserZoomedRef.current = false;

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.floor(entry.contentRect.width);
      const h = Math.floor(entry.contentRect.height);
      if (w > 0 && h > 0) {
        const wasZero = !hasSizedRef.current;
        hasSizedRef.current = true;
        suppressZoomMarkRef.current = true;
        chart.resize(w, h);
        if ((wasZero || !isUserZoomedRef.current) && seriesRef.current.some((s) => hasRenderablePoints(s.data))) {
          chart.timeScale().fitContent();
          hasFittedRef.current = true;
        }
        requestAnimationFrame(() => {
          suppressZoomMarkRef.current = false;
        });
      }
    });
    ro.observe(el);

    const onCrosshair = (param: { time?: Time; seriesData: Map<ISeriesApi<SeriesType>, unknown> }) => {
      const list = seriesRef.current;
      if (!param.time) {
        updateHudFromLatest();
        if (syncGroup) {
          broadcastCrosshairTime(syncGroup, resolvedId, null);
          crosshairSync?.clearTime(resolvedId);
        }
        return;
      }

      if (hudTimeRef.current) {
        hudTimeRef.current.textContent = formatLightweightTime(param.time, isIntradayRef.current);
      }
      if (hudSubRef.current) {
        const sub = crosshairSubtextRef.current?.(param.time) ?? '';
        hudSubRef.current.textContent = sub;
      }
      for (const s of list) {
        const track = tracksRef.current.get(s.id);
        const valEl = hudValRefs.current.get(s.id);
        if (!track || !valEl) continue;
        const point = param.seriesData.get(track.api);
        valEl.textContent = point ? formatSeriesDatum(s, point) : '—';
      }

      if (syncGroup) {
        broadcastCrosshairTime(syncGroup, resolvedId, param.time);
        crosshairSync?.emitTime(resolvedId, timeSortKey(param.time) * 1000, isIntradayRef.current);
      }
    };
    chart.subscribeCrosshairMove(onCrosshair);

    const onLogicalRange = (range: { from: number; to: number } | null) => {
      if (!range) return;
      if (suppressZoomMarkRef.current) return;
      isUserZoomedRef.current = true;
      let maxLen = 0;
      for (const s of seriesRef.current) {
        if (s.data.length > maxLen) maxLen = s.data.length;
      }
      if (maxLen >= 2) {
        saveLightweightZoom(resolvedId, computeSavedBarZoom(range, maxLen));
      }
      if (syncGroup) {
        broadcastLogicalRange(syncGroup, resolvedId, range as never);
      }
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onLogicalRange);

    const unsubscribeScopeReset = subscribeZoomScopeReset(() => {
      isUserZoomedRef.current = false;
      hasFittedRef.current = false;
    });

    const unregisterSync = syncGroup
      ? registerSyncParticipant(syncGroup, {
          id: resolvedId,
          chart,
          getAnchorSeries: () => {
            const firstId = seriesRef.current[0]?.id;
            return firstId ? tracksRef.current.get(firstId)?.api ?? null : null;
          },
          getValueAtTime: (time) => valueLookupRef.current.get(timeToKey(time)),
        })
      : undefined;

    const unregisterGlobal =
      syncGroup && crosshairSync
        ? crosshairSync.registerLightweight({
            id: resolvedId,
            getAxisMs: () => axisMsRef.current,
            onSyncHover: (idx) => {
              const targetTime = axisTimesRef.current[idx];
              const firstId = seriesRef.current[0]?.id;
              const anchor = firstId ? tracksRef.current.get(firstId)?.api ?? null : null;
              if (!targetTime || !anchor) return;
              const val = valueLookupRef.current.get(timeToKey(targetTime)) ?? 0;
              chart.setCrosshairPosition(val, targetTime, anchor);
              if (hudTimeRef.current) {
                hudTimeRef.current.textContent = formatLightweightTime(targetTime, isIntradayRef.current);
              }
            },
            onSyncClear: () => {
              chart.clearCrosshairPosition();
              updateHudFromLatest();
            },
          })
        : undefined;

    const onWheel = (e: WheelEvent) => {
      if (e.shiftKey || e.deltaY === 0 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const list = seriesRef.current;
      let maxLen = 0;
      for (const s of list) {
        if (s.data.length > maxLen) maxLen = s.data.length;
      }
      if (maxLen <= 0) return;

      const ts = chart.timeScale();
      const range = ts.getVisibleLogicalRange();
      if (!range) return;

      e.preventDefault();
      e.stopPropagation();

      const factor = wheelDeltaToZoomFactor(e.deltaY, e.deltaMode);
      const next = computeLatestAnchoredLogicalRange(range, maxLen, factor);
      isUserZoomedRef.current = true;
      saveLightweightZoom(resolvedId, computeSavedBarZoom(next, maxLen));
      ts.setVisibleLogicalRange(next);
    };
    el.addEventListener('wheel', onWheel, { passive: false, capture: true });

    return () => {
      unsubscribeScopeReset();
      el.removeEventListener('wheel', onWheel, { capture: true });
      unregisterGlobal?.();
      unregisterSync?.();
      chart.unsubscribeCrosshairMove(onCrosshair);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onLogicalRange);
      ro.disconnect();
      tracksRef.current.clear();
      primitiveRef.current = null;
      primitiveSeriesIdRef.current = null;
      chart.remove();
      chartRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedId, syncGroup, crosshairSync]);

  // Register screenshot capture for PDF/image export
  useEffect(() => {
    if (!registry) return;
    registry.registerCanvas(
      resolvedId,
      resolvedTitle,
      () => {
        const chart = chartRef.current;
        if (!chart) return null;
        try {
          const canvas = chart.takeScreenshot(true, false);
          return {
            dataUrl: canvas.toDataURL('image/png'),
            width: canvas.width,
            height: canvas.height,
          };
        } catch {
          return null;
        }
      },
      () => activeThemeRef.current,
    );
    return () => registry.unregister(resolvedId);
  }, [registry, resolvedId, resolvedTitle]);

  // Apply theme, axis visibility, margins, and intraday formatting updates without recreating chart
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const opts = buildChartOptions(activeTheme, isIntraday, hasLeftSeries, hasRightSeries, leftScaleMargins, rightScaleMargins);
    const { barSpacing: _ignoreBarSpacing, ...timeScaleWithoutSpacing } = opts.timeScale;
    chart.applyOptions({
      ...opts,
      timeScale: timeScaleWithoutSpacing,
    });
  }, [activeTheme, isIntraday, hasLeftSeries, hasRightSeries, leftScaleMargins, rightScaleMargins]);

  // Reconcile series definitions, O(1) incremental live tick updates, markers, price lines & primitives
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const tracks = tracksRef.current;
    const incomingIds = new Set(series.map((s) => s.id));
    const datasetChanged = dataKey !== undefined && lastDataKeyRef.current !== undefined && lastDataKeyRef.current !== dataKey;
    if (datasetChanged) {
      isUserZoomedRef.current = false;
      hasFittedRef.current = false;
    }

    // Remove stale or kind-changed series
    for (const [sid, track] of tracks.entries()) {
      const next = series.find((s) => s.id === sid);
      if (!next || next.kind !== track.kind) {
        if (primitiveSeriesIdRef.current === sid && primitiveRef.current) {
          try {
            track.api.detachPrimitive(primitiveRef.current);
          } catch {
            // Ignore detach error
          }
          primitiveSeriesIdRef.current = null;
        }
        try {
          chart.removeSeries(track.api);
        } catch {
          // Ignore remove error
        }
        tracks.delete(sid);
      }
    }

    // Track max series length before update so live edge viewers follow newly created candles
    let prevMaxLen = 0;
    for (const track of tracks.values()) {
      if (track.prevLen > prevMaxLen) prevMaxLen = track.prevLen;
    }
    let nextMaxLen = 0;
    for (const def of series) {
      if (def.data.length > nextMaxLen) nextMaxLen = def.data.length;
    }

    // Save current visible range before mutating data if user has zoomed
    const savedRange = isUserZoomedRef.current && !datasetChanged
      ? chart.timeScale().getVisibleLogicalRange()
      : null;

    // Suppress internal range-change callbacks emitted by setData()/update() so dataset switches
    // never mark user zoom or broadcast transient shrunk ranges across syncGroup siblings.
    suppressZoomMarkRef.current = true;
    try {
    // Create or update each series
    for (let i = 0; i < series.length; i++) {
      const def = series[i];
      const visible = !hiddenIds.has(def.id);
      let track = tracks.get(def.id);

      if (!track) {
        const api = createTypedSeries(chart, def, visible);
        track = {
          api,
          kind: def.kind,
          priceLines: [],
          markersPlugin: null,
          prevLen: 0,
          prevFirstKey: null,
          prevLastKey: null,
        };
        tracks.set(def.id, track);
      } else {
        updateSeriesStyling(track.api, def, visible);
      }

      // Attach regime/vertical-line backdrop primitive to the first series
      if (i === 0 && primitiveRef.current && primitiveSeriesIdRef.current !== def.id) {
        if (primitiveSeriesIdRef.current) {
          const prevOwner = tracks.get(primitiveSeriesIdRef.current);
          if (prevOwner) {
            try {
              prevOwner.api.detachPrimitive(primitiveRef.current);
            } catch {
              // Ignore
            }
          }
        }
        track.api.attachPrimitive(primitiveRef.current);
        primitiveSeriesIdRef.current = def.id;
      }

      // Data update: prefer O(1) incremental `series.update()` on live WebSocket ticks
      const times = def.data.map((d) => d.time);
      const canInc =
        !datasetChanged &&
        track.prevLen > 0 &&
        canIncrementalUpdate(track.prevLen, track.prevFirstKey, track.prevLastKey, times);

      if (canInc && def.data.length > 0) {
        try {
          track.api.update(def.data[def.data.length - 1] as never);
        } catch {
          track.api.setData(def.data as never);
        }
      } else {
        track.api.setData(def.data as never);
      }

      track.prevLen = def.data.length;
      track.prevFirstKey = times.length > 0 ? timeToKey(times[0]) : null;
      track.prevLastKey = times.length > 0 ? timeToKey(times[times.length - 1]) : null;

      // Sync anchor value lookup table & global crosshair axis timestamps
      if (i === 0) {
        const lookup = new Map<string, number>();
        const aTimes: Time[] = [];
        const aMs: number[] = [];
        for (let k = 0; k < def.data.length; k++) {
          const pt = def.data[k];
          const num = extractNumericValue(pt);
          if (num !== undefined) lookup.set(timeToKey(pt.time), num);
          aTimes.push(pt.time);
          aMs.push(timeSortKey(pt.time) * 1000);
        }
        valueLookupRef.current = lookup;
        axisTimesRef.current = aTimes;
        axisMsRef.current = aMs;
      }

      // Reconcile horizontal price lines
      for (const pl of track.priceLines) {
        try {
          track.api.removePriceLine(pl);
        } catch {
          // Ignore
        }
      }
      track.priceLines = (def.priceLines ?? []).map((pDef) =>
        track!.api.createPriceLine({
          price: pDef.price,
          title: pDef.title ?? '',
          color: pDef.color,
          lineWidth: pDef.lineWidth ?? 1,
          lineStyle: pDef.lineStyle ?? LineStyle.Dashed,
          axisLabelVisible: pDef.axisLabelVisible ?? true,
        }),
      );

      // Reconcile v5 markers plugin
      const nextMarkers = def.markers ?? [];
      if (nextMarkers.length > 0) {
        if (!track.markersPlugin) {
          track.markersPlugin = createSeriesMarkers(track.api, nextMarkers);
        } else {
          track.markersPlugin.setMarkers(nextMarkers);
        }
      } else if (track.markersPlugin) {
        track.markersPlugin.setMarkers([]);
      }
    }

    // Update Canvas background regime bands & vertical break lines
    if (primitiveRef.current) {
      primitiveRef.current.updateData(regimeBands ?? [], verticalLines ?? []);
    }

    // Remove unused ids check
    for (const sid of Array.from(tracks.keys())) {
      if (!incomingIds.has(sid)) tracks.delete(sid);
    }

    // Restore user zoom (including across ticker switches on the same interval/range) or fit content
    if (hasData) {
      if (savedRange) {
        const barDelta = nextMaxLen - prevMaxLen;
        const followingLiveEdge = barDelta > 0 && savedRange.to >= prevMaxLen - 1.5;
        chart.timeScale().setVisibleLogicalRange(
          followingLiveEdge
            ? { from: savedRange.from + barDelta, to: savedRange.to + barDelta }
            : savedRange,
        );
      } else if (!hasFittedRef.current || datasetChanged) {
        const persistedZoom = getLightweightZoom(resolvedId);
        const restored = persistedZoom
          ? restoreLogicalRangeFromBarZoom(persistedZoom, nextMaxLen)
          : null;
        if (restored) {
          chart.timeScale().setVisibleLogicalRange(restored);
          isUserZoomedRef.current = true;
        } else {
          chart.timeScale().fitContent();
        }
        hasFittedRef.current = true;
      }
    }
    } finally {
      requestAnimationFrame(() => {
        suppressZoomMarkRef.current = false;
      });
    }

    lastDataKeyRef.current = dataKey;
    updateHudFromLatest();
  }, [series, regimeBands, verticalLines, hiddenIds, dataKey, hasData, updateHudFromLatest]);

  // Trigger resize cleanly when entering/exiting fullscreen
  useEffect(() => {
    const chart = chartRef.current;
    const el = containerRef.current;
    if (!chart || !el) return;
    const raf = requestAnimationFrame(() => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) chart.resize(Math.floor(r.width), Math.floor(r.height));
    });
    return () => cancelAnimationFrame(raf);
  }, [isFullscreen]);

  const handleZoomStep = useCallback((factor: number) => {
    const chart = chartRef.current;
    if (!chart) return;
    const list = seriesRef.current;
    let maxLen = 0;
    for (const s of list) {
      if (s.data.length > maxLen) maxLen = s.data.length;
    }
    if (maxLen <= 0) return;
    const ts = chart.timeScale();
    const range = ts.getVisibleLogicalRange();
    if (!range) return;
    const next = computeLatestAnchoredLogicalRange(range, maxLen, factor);
    isUserZoomedRef.current = true;
    saveLightweightZoom(resolvedId, computeSavedBarZoom(next, maxLen));
    ts.setVisibleLogicalRange(next);
  }, [resolvedId]);

  const handleResetZoom = useCallback(() => {
    const chart = chartRef.current;
    if (!chart) return;
    isUserZoomedRef.current = false;
    clearLightweightZoom(resolvedId);
    suppressZoomMarkRef.current = true;
    chart.priceScale('right').applyOptions({ autoScale: true });
    chart.priceScale('left').applyOptions({ autoScale: true });
    chart.timeScale().fitContent();
    requestAnimationFrame(() => {
      suppressZoomMarkRef.current = false;
    });
  }, [resolvedId]);

  const toggleSeriesVisibility = useCallback((sid: string) => {
    setHiddenIds((prev) => {
      const next = new Set(prev);
      if (next.has(sid)) next.delete(sid);
      else next.add(sid);
      return next;
    });
  }, []);

  const canvasHeightStyle = isFullscreen ? 'calc(100vh - 76px)' : `${height}px`;
  const legendItems = series.filter((s) => s.showInLegend !== false);

  return (
    <div
      id={id}
      className={
        isFullscreen
          ? 'fixed inset-0 z-[120] flex flex-col bg-[var(--bg-panel)] text-[var(--text-primary)]'
          : `flex flex-col w-full min-w-0 bg-transparent ${className}`
      }
      data-testid={testId ? `${testId}-root` : undefined}
    >
      {/* Compact Instrument Header: live 60fps scrubbed legend + zoom/fullscreen controls */}
      <div
        className={`flex items-center justify-between gap-2 px-2.5 min-h-[26px] py-1 border-b border-[var(--border-subtle)]/70 bg-[var(--bg-elevated)]/30 shrink-0 ${
          isFullscreen ? 'px-4 min-h-[34px]' : ''
        }`}
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 font-mono text-[10px] leading-none">
          {isFullscreen && (
            <span className="uppercase tracking-[0.06em] font-semibold text-[var(--text-primary)] whitespace-nowrap pr-2 border-r border-[var(--border-subtle)]">
              {resolvedTitle}
            </span>
          )}
          {leftAxisLabel && (
            <span className="text-[9px] uppercase tracking-[0.05em] text-[var(--text-muted)] pr-1.5 border-r border-[var(--border-subtle)]/70 whitespace-nowrap">
              L:{leftAxisLabel}
            </span>
          )}
          {showLegend &&
            legendItems.map((s) => {
              const hidden = hiddenIds.has(s.id);
              const swatch = seriesSwatchColor(s);
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => toggleSeriesVisibility(s.id)}
                  title={hidden ? `Show ${s.label}` : `Hide ${s.label}`}
                  className={`inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-opacity ${
                    hidden ? 'opacity-35 line-through' : 'opacity-100'
                  }`}
                >
                  <span
                    className="inline-block h-[6px] w-[6px] rounded-[1px] shrink-0"
                    style={{ backgroundColor: swatch }}
                  />
                  <span className="text-[var(--text-secondary)]">{s.label}</span>
                  <span
                    ref={(el) => {
                      if (el) hudValRefs.current.set(s.id, el);
                      else hudValRefs.current.delete(s.id);
                    }}
                    className="tabular-nums font-medium text-[var(--text-primary)]"
                  >
                    {formatSeriesDatum(s, getLatestDatum(s))}
                  </span>
                </button>
              );
            })}
          <span
            ref={hudTimeRef}
            className="text-[var(--text-muted)] tabular-nums whitespace-nowrap ml-1"
          />
          <span
            ref={hudSubRef}
            className="text-[var(--accent-primary)] tabular-nums whitespace-nowrap"
          />
        </div>

        <div className="flex items-center gap-1 shrink-0 font-mono text-[9px]">
          {rightAxisLabel && (
            <span className="text-[9px] uppercase tracking-[0.05em] text-[var(--text-muted)] mr-1 whitespace-nowrap">
              R:{rightAxisLabel}
            </span>
          )}
          <button
            type="button"
            onClick={() => handleZoomStep(0.75)}
            title="Zoom in"
            aria-label={`Zoom in ${resolvedTitle}`}
            className="h-[18px] w-[18px] inline-flex items-center justify-center rounded-[2px] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
          >
            <Plus className="h-2.5 w-2.5" />
          </button>
          <button
            type="button"
            onClick={() => handleZoomStep(1.33)}
            title="Zoom out"
            aria-label={`Zoom out ${resolvedTitle}`}
            className="h-[18px] w-[18px] inline-flex items-center justify-center rounded-[2px] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
          >
            <Minus className="h-2.5 w-2.5" />
          </button>
          <button
            type="button"
            onClick={handleResetZoom}
            title="Reset zoom"
            aria-label={`Reset zoom for ${resolvedTitle}`}
            className="h-[18px] w-[18px] inline-flex items-center justify-center rounded-[2px] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
          >
            <RotateCcw className="h-2.5 w-2.5" />
          </button>
          <button
            type="button"
            onClick={() => setIsFullscreen((v) => !v)}
            title={isFullscreen ? 'Exit fullscreen (Esc)' : 'Expand to fullscreen'}
            aria-label={isFullscreen ? `Exit fullscreen for ${resolvedTitle}` : `Expand ${resolvedTitle} to fullscreen`}
            className="h-[18px] w-[18px] inline-flex items-center justify-center rounded-[2px] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--accent-primary)] hover:border-[var(--accent-primary)] cursor-pointer"
          >
            {isFullscreen ? <Minimize2 className="h-2.5 w-2.5" /> : <Maximize2 className="h-2.5 w-2.5" />}
          </button>
        </div>
      </div>

      {/* Canvas mount */}
      <div
        className="relative w-full min-w-0 select-none"
        style={{ height: canvasHeightStyle }}
        onDoubleClick={handleResetZoom}
        data-testid={testId}
        data-crosshair-synced={syncGroup && crosshairSync ? 'true' : undefined}
      >
        <div ref={containerRef} className="w-full h-full" />
        {!hasData && (
          <div
            data-empty-state="true"
            className="absolute inset-0 flex items-center justify-center px-4 text-center font-mono text-[11px] text-[var(--text-muted)] pointer-events-none"
          >
            {emptyMessage ?? 'No data available.'}
          </div>
        )}
      </div>
    </div>
  );
};
