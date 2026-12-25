import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import * as echarts from 'echarts';
import type { ECharts, EChartsCoreOption } from 'echarts';
import { Maximize2, Minimize2, Minus, Plus, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { ThemeMode } from '../../lib/quant/types';
import { useChartRegistry } from '../../providers/ChartRegistryProvider';
import { useCrosshairSync } from '../../providers/CrosshairSyncProvider';
import {
  type AxisTemporalData,
  extractAxisTemporalData,
} from '../../lib/charts/crosshairSync';
import {
  type ChartZoomState,
  type ZoomAxisMode,
  applyZoomStepToState,
  buildZoomEnhancedOption,
  buildZoomKey,
  computeScaledWindow,
  extractZoomStateFromOption,
  isZoomStateActive,
  wheelDeltaToZoomFactor,
} from './chartZoom';
import { shouldUseNotMerge } from './chartPatch';
import { hasRenderableEChartsData, polishEChartsOption } from './chartPolish';
import { subscribeZoomScopeReset } from './zoomPersistence';
import {
  enhanceLegendHighlightOption,
  resolveLegendEventSeriesName,
} from './legendHighlight';
import {
  LegendShaderOverlay,
  type LegendShaderOverlayHandle,
} from './LegendShaderOverlay';

export const MASTER_SYNC_GROUP = 'master-sync';

export const ECHARTS_THEME_NAMES: Record<ThemeMode, string> = {
  dark: 'aleph-dark',
  light: 'aleph-light',
};

export interface TerminalChartTheme {
  backgroundColor: string;
  color: string[];
  textStyle: {
    fontFamily: string;
    color: string;
  };
  title: {
    textStyle: { color: string };
    subtextStyle: { color: string };
  };
  legend: {
    textStyle: { color: string };
    pageTextStyle: { color: string };
    pageIconColor: string;
    pageIconInactiveColor: string;
  };
  tooltip: {
    backgroundColor: string;
    borderColor: string;
    borderWidth: number;
    textStyle: { color: string; fontFamily: string };
    axisPointer: {
      lineStyle: { color: string; width: number; type: 'dashed' };
      crossStyle: { color: string; width: number; type: 'dashed' };
      label: { backgroundColor: string; color: string };
    };
  };
  categoryAxis: {
    axisLine: { lineStyle: { color: string } };
    axisTick: { lineStyle: { color: string } };
    axisLabel: { color: string };
    splitLine: { lineStyle: { color: string; type: 'dashed' } };
  };
  valueAxis: {
    axisLine: { lineStyle: { color: string } };
    axisTick: { lineStyle: { color: string } };
    axisLabel: { color: string };
    splitLine: { lineStyle: { color: string; type: 'dashed' } };
  };
  dataZoom: {
    backgroundColor: string;
    borderColor: string;
    fillerColor: string;
    handleStyle: { color: string; borderColor: string };
    textStyle: { color: string };
  };
}

const MONO_STACK = '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

export const TERMINAL_ECHARTS_THEMES: Record<ThemeMode, TerminalChartTheme> = {
  dark: {
    backgroundColor: 'transparent',
    color: ['#ECEFF4', '#3B82F6', '#E5A00D', '#22B8CF', '#A78BFA', '#F04452'],
    textStyle: { fontFamily: MONO_STACK, color: '#8E98A8' },
    title: {
      textStyle: { color: '#ECEFF4' },
      subtextStyle: { color: '#596273' },
    },
    legend: {
      textStyle: { color: '#8E98A8' },
      pageTextStyle: { color: '#596273' },
      pageIconColor: '#E5A00D',
      pageIconInactiveColor: '#2C3340',
    },
    tooltip: {
      backgroundColor: '#12151A',
      borderColor: '#2C3340',
      borderWidth: 1,
      textStyle: { color: '#ECEFF4', fontFamily: MONO_STACK },
      axisPointer: {
        lineStyle: { color: 'rgba(229, 160, 13, 0.45)', width: 1, type: 'dashed' },
        crossStyle: { color: 'rgba(229, 160, 13, 0.45)', width: 1, type: 'dashed' },
        label: { backgroundColor: '#222834', color: '#ECEFF4' },
      },
    },
    categoryAxis: {
      axisLine: { lineStyle: { color: 'transparent' } },
      axisTick: { lineStyle: { color: 'transparent' } },
      axisLabel: { color: '#596273' },
      splitLine: { lineStyle: { color: 'rgba(255, 255, 255, 0.05)', type: 'dashed' } },
    },
    valueAxis: {
      axisLine: { lineStyle: { color: 'transparent' } },
      axisTick: { lineStyle: { color: 'transparent' } },
      axisLabel: { color: '#8E98A8' },
      splitLine: { lineStyle: { color: 'rgba(255, 255, 255, 0.05)', type: 'dashed' } },
    },
    dataZoom: {
      backgroundColor: 'transparent',
      borderColor: '#1C2029',
      fillerColor: 'rgba(236, 239, 244, 0.08)',
      handleStyle: { color: '#2C3340', borderColor: '#8E98A8' },
      textStyle: { color: '#596273' },
    },
  },
  light: {
    backgroundColor: 'transparent',
    color: ['#0F1218', '#1D4ED8', '#B4690E', '#0E7490', '#6D28D9', '#C92A3E'],
    textStyle: { fontFamily: MONO_STACK, color: '#4E5869' },
    title: {
      textStyle: { color: '#0F1218' },
      subtextStyle: { color: '#7E889B' },
    },
    legend: {
      textStyle: { color: '#4E5869' },
      pageTextStyle: { color: '#7E889B' },
      pageIconColor: '#B4690E',
      pageIconInactiveColor: '#C5CCD8',
    },
    tooltip: {
      backgroundColor: '#F6F7F9',
      borderColor: '#C5CCD8',
      borderWidth: 1,
      textStyle: { color: '#0F1218', fontFamily: MONO_STACK },
      axisPointer: {
        lineStyle: { color: 'rgba(180, 105, 14, 0.45)', width: 1, type: 'dashed' },
        crossStyle: { color: 'rgba(180, 105, 14, 0.45)', width: 1, type: 'dashed' },
        label: { backgroundColor: '#E3E7EE', color: '#0F1218' },
      },
    },
    categoryAxis: {
      axisLine: { lineStyle: { color: 'transparent' } },
      axisTick: { lineStyle: { color: 'transparent' } },
      axisLabel: { color: '#7E889B' },
      splitLine: { lineStyle: { color: 'rgba(15, 18, 24, 0.06)', type: 'dashed' } },
    },
    valueAxis: {
      axisLine: { lineStyle: { color: 'transparent' } },
      axisTick: { lineStyle: { color: 'transparent' } },
      axisLabel: { color: '#4E5869' },
      splitLine: { lineStyle: { color: 'rgba(15, 18, 24, 0.06)', type: 'dashed' } },
    },
    dataZoom: {
      backgroundColor: 'transparent',
      borderColor: '#E2E5EC',
      fillerColor: 'rgba(15, 18, 24, 0.07)',
      handleStyle: { color: '#C5CCD8', borderColor: '#4E5869' },
      textStyle: { color: '#7E889B' },
    },
  },
};

let themesRegistered = false;
export function ensureTerminalThemesRegistered(): void {
  if (themesRegistered) return;
  echarts.registerTheme(ECHARTS_THEME_NAMES.dark, TERMINAL_ECHARTS_THEMES.dark);
  echarts.registerTheme(ECHARTS_THEME_NAMES.light, TERMINAL_ECHARTS_THEMES.light);
  themesRegistered = true;
}

const syncGroupCounts = new Map<string, number>();

export interface DataZoomEventPayload {
  start?: number;
  end?: number;
  batch?: { start?: number; end?: number }[];
}

/** Extract normalized [startPct, endPct] bounds clamped to [0, 100] from ECharts dataZoom events. */
export function resolveZoomBounds(params: DataZoomEventPayload): [number, number] | null {
  const b = params.batch?.[0];
  const rawStart = typeof b?.start === 'number' ? b.start : params.start;
  const rawEnd = typeof b?.end === 'number' ? b.end : params.end;
  if (typeof rawStart !== 'number' || typeof rawEnd !== 'number') return null;
  if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) return null;
  const start = Math.max(0, Math.min(100, rawStart));
  const end = Math.max(start, Math.min(100, rawEnd));
  return [start, end];
}

function readDocumentTheme(): ThemeMode {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

function formatZoomSummary(state: ChartZoomState): string {
  const x = state[buildZoomKey('x', 0)];
  const y = state[buildZoomKey('y', 0)];
  const parts: string[] = [];
  if (x && typeof x.start === 'number' && typeof x.end === 'number' && (x.start > 0.05 || x.end < 99.95)) {
    parts.push(`X ${Math.round(x.start)}–${Math.round(x.end)}%`);
  }
  if (y && typeof y.start === 'number' && typeof y.end === 'number' && (y.start > 0.05 || y.end < 99.95)) {
    parts.push(`Y ${Math.round(y.start)}–${Math.round(y.end)}%`);
  }
  return parts.join(' · ');
}

function inferChartTitle(option: EChartsCoreOption, exportTitle?: string, testId?: string, resolvedId?: string): string {
  const rawTitle = (option as { title?: { text?: string } | { text?: string }[] })?.title;
  const inferredTitle = Array.isArray(rawTitle) ? rawTitle[0]?.text : rawTitle?.text;
  if (exportTitle) return exportTitle;
  if (inferredTitle) return inferredTitle;
  if (testId) return testId.replace(/-chart$/i, '').replace(/[-_]+/g, ' ').toUpperCase();
  return resolvedId || 'Chart';
}

export interface SyncedChartProps {
  option: EChartsCoreOption;
  /** Legacy prop retained for compatibility; natural height-driven geometry is used by default. */
  height?: number | string;
  /** Enforce square (1:1) canvas geometry. Defaults to false so charts use natural ratios per type. */
  square?: boolean;
  /** ECharts connection group name. Pass `"master-sync"` (via `MASTER_SYNC_GROUP`) to sync crosshairs and X zoom. */
  syncGroup?: string | false;
  /** Explicit terminal theme override. When omitted, tracks `<html class="dark">` dynamically. */
  theme?: ThemeMode;
  /** Optional loading overlay state. */
  loading?: boolean;
  /** Optional empty state message shown instead of blank canvas. */
  emptyMessage?: string;
  /** Fires whenever the user zooms or pans the chart time window. */
  onDataZoom?: (startPct: number, endPct: number) => void;
  /** Fires after the ECharts instance is initialized or recreated on theme change. */
  onChartReady?: (instance: ECharts) => void;
  /** Stable identifier for PDF export registry. Defaults to React useId(). */
  chartId?: string;
  /** Human-readable chart title used in fullscreen header and PDF export. */
  exportTitle?: string;
  /** Optional explicit date/timestamp values aligned with the chart's category xAxis (e.g. option expiries behind "15d" labels). */
  syncTimeValues?: readonly (string | number)[];
  /** Optional explicit xAxis indices to sync when `syncTimeValues` is supplied. */
  syncXAxisIndices?: readonly number[];
  /** Optional maximum gap tolerance in milliseconds for matching sparse temporal series (e.g. options expiries). */
  syncMaxGapMs?: number;
  /** Optional callback fired when a sibling chart moves the global crosshair to a matching timestamp on this chart. */
  onSyncTimeHover?: (dataIndex: number, epochMs: number, instance: ECharts) => void;
  /** Optional callback fired when a sibling chart clears the global crosshair. */
  onSyncTimeClear?: (instance: ECharts) => void;
  id?: string;
  className?: string;
  testId?: string;
}

/**
 * Reusable Apache ECharts wrapper for Aleph:
 * - Square (1:1) responsive canvas geometry across all charts
 * - Horizontal & vertical zoom (mousewheel, drag-pan, XY/X/Y lock, +/- buttons, toggleable sliders)
 * - Fullscreen expand/collapse without tearing down the chart instance or losing zoom state
 * - Preserves X and Y zoom windows continuously across live WebSocket tick updates
 * - Registers & switches `aleph-dark` / `aleph-light` themes dynamically
 * - Registers live instance with `ChartRegistryProvider` for crisp 2x native PNG export
 */
export const SyncedChart: React.FC<SyncedChartProps> = ({
  option,
  height = 280,
  square = false,
  syncGroup,
  theme,
  loading = false,
  emptyMessage,
  onDataZoom,
  onChartReady,
  chartId,
  exportTitle,
  syncTimeValues,
  syncXAxisIndices,
  syncMaxGapMs,
  onSyncTimeHover,
  onSyncTimeClear,
  id,
  className = '',
  testId,
}) => {
  const autoId = useId();
  const registry = useChartRegistry();
  const crosshairSync = useCrosshairSync();
  const resolvedId = chartId || testId || autoId;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<ECharts | null>(null);
  const shaderOverlayRef = useRef<LegendShaderOverlayHandle | null>(null);
  const hoveredLegendSeriesRef = useRef<string | null>(null);
  const zoomStateRef = useRef<ChartZoomState>({});
  const appliedOptionRef = useRef<EChartsCoreOption | null>(null);
  const applyingOptionRef = useRef(false);
  const zoomCbRef = useRef(onDataZoom);
  const readyCbRef = useRef(onChartReady);
  const syncMaxGapRef = useRef(syncMaxGapMs);
  const onSyncHoverRef = useRef(onSyncTimeHover);
  const onSyncClearRef = useRef(onSyncTimeClear);
  const axisCountsRef = useRef<{ x: number; y: number }>({ x: 1, y: 1 });
  const xInsideZoomIdsRef = useRef<string[]>([]);
  const isCartesianRef = useRef(false);

  const [docTheme, setDocTheme] = useState<ThemeMode>(readDocumentTheme);
  const activeTheme: ThemeMode = theme ?? docTheme;
  const activeThemeRef = useRef<ThemeMode>(activeTheme);

  const [zoomMode, setZoomMode] = useState<ZoomAxisMode>('x');
  const zoomModeRef = useRef<ZoomAxisMode>(zoomMode);
  const [slidersOpen, setSlidersOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [zoomSummary, setZoomSummary] = useState('');
  const [hasZoom, setHasZoom] = useState(false);

  const effectiveShowSliders = slidersOpen || isFullscreen;

  const hasRenderableData = useMemo(() => hasRenderableEChartsData(option), [option]);
  const isEmptyState = Boolean(emptyMessage) || (!loading && !hasRenderableData);

  const enhanced = useMemo(() => {
    const zoomed = buildZoomEnhancedOption(option, {
      chartId: resolvedId,
      zoomMode,
      savedZoom: zoomStateRef.current,
      theme: activeTheme,
      showSliders: effectiveShowSliders,
      anchorLatestOnWheel: true,
    });
    return {
      ...zoomed,
      option: polishEChartsOption(enhanceLegendHighlightOption(zoomed.option)),
    };
  }, [option, resolvedId, zoomMode, activeTheme, effectiveShowSliders]);

  axisCountsRef.current = { x: enhanced.xGroupCount || 1, y: enhanced.yGroupCount || 1 };
  xInsideZoomIdsRef.current = enhanced.xInsideZoomIds;
  isCartesianRef.current = enhanced.isCartesian;
  zoomModeRef.current = zoomMode;

  const optionRef = useRef<EChartsCoreOption>(enhanced.option);
  optionRef.current = enhanced.option;
  zoomCbRef.current = onDataZoom;
  readyCbRef.current = onChartReady;
  syncMaxGapRef.current = syncMaxGapMs;
  onSyncHoverRef.current = onSyncTimeHover;
  onSyncClearRef.current = onSyncTimeClear;
  activeThemeRef.current = activeTheme;

  const temporalData = useMemo<AxisTemporalData | null>(
    () => (syncGroup === false ? null : extractAxisTemporalData(option, syncTimeValues, syncXAxisIndices)),
    [option, syncGroup, syncTimeValues, syncXAxisIndices],
  );
  const temporalDataRef = useRef<AxisTemporalData | null>(temporalData);
  temporalDataRef.current = temporalData;
  const hasTemporalSync = Boolean(crosshairSync && syncGroup !== false && temporalData);

  const resolvedTitle = useMemo(
    () => inferChartTitle(option, exportTitle, testId, resolvedId),
    [option, exportTitle, testId, resolvedId],
  );

  const syncZoomUiState = useCallback((state: ChartZoomState) => {
    const active = isZoomStateActive(state);
    const summary = active ? formatZoomSummary(state) : '';
    setHasZoom((prev) => (prev === active ? prev : active));
    setZoomSummary((prev) => (prev === summary ? prev : summary));
  }, []);

  const applyZoomStateNow = useCallback((nextState: ChartZoomState) => {
    zoomStateRef.current = nextState;
    syncZoomUiState(nextState);
    const inst = chartRef.current;
    if (!inst || inst.isDisposed()) return;
    const rebuilt = buildZoomEnhancedOption(option, {
      chartId: resolvedId,
      zoomMode,
      savedZoom: nextState,
      theme: activeTheme,
      showSliders: effectiveShowSliders,
      anchorLatestOnWheel: true,
    });
    xInsideZoomIdsRef.current = rebuilt.xInsideZoomIds;
    isCartesianRef.current = rebuilt.isCartesian;
    optionRef.current = rebuilt.option;
    applyingOptionRef.current = true;
    try {
      inst.setOption(rebuilt.option, { notMerge: true, lazyUpdate: false });
      appliedOptionRef.current = rebuilt.option;
    } finally {
      applyingOptionRef.current = false;
    }
  }, [option, resolvedId, zoomMode, activeTheme, effectiveShowSliders, syncZoomUiState]);

  const handleZoomStep = useCallback((direction: 'in' | 'out') => {
    const { x, y } = axisCountsRef.current;
    const nextState = applyZoomStepToState(zoomStateRef.current, x, y, zoomMode, direction);
    applyZoomStateNow(nextState);
  }, [zoomMode, applyZoomStateNow]);

  const handleResetZoom = useCallback(() => {
    applyZoomStateNow({});
    zoomCbRef.current?.(0, 100);
  }, [applyZoomStateNow]);

  // Clear saved zoom only when global interval|range scope changes (ticker switches keep zoom)
  useEffect(() => {
    return subscribeZoomScopeReset(() => {
      zoomStateRef.current = {};
      syncZoomUiState({});
    });
  }, [syncZoomUiState]);

  // Escape exits fullscreen cleanly
  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      document.body.style.overflow = prevOverflow;
    };
  }, [isFullscreen]);

  // Resize chart smoothly when toggling fullscreen
  useEffect(() => {
    const inst = chartRef.current;
    if (!inst || inst.isDisposed()) return;
    const raf = requestAnimationFrame(() => {
      if (chartRef.current && !chartRef.current.isDisposed()) {
        chartRef.current.resize();
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [isFullscreen]);

  // Automatically observe `<html class="dark">` when theme prop is not explicitly supplied
  useEffect(() => {
    if (theme !== undefined || typeof document === 'undefined') return;
    setDocTheme(readDocumentTheme());

    const mo = new MutationObserver(() => {
      const next = readDocumentTheme();
      setDocTheme((prev) => (prev === next ? prev : next));
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => mo.disconnect();
  }, [theme]);

  // Initialize / re-initialize ECharts instance on theme or syncGroup change only
  useEffect(() => {
    const el = containerRef.current;
    if (!el || isEmptyState) return;

    ensureTerminalThemesRegistered();

    const instance = echarts.init(el, ECHARTS_THEME_NAMES[activeTheme], {
      renderer: 'canvas',
      devicePixelRatio: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1,
    });
    chartRef.current = instance;

    const useNativeConnect = Boolean(syncGroup && !hasTemporalSync);
    if (useNativeConnect && syncGroup) {
      instance.group = syncGroup;
      syncGroupCounts.set(syncGroup, (syncGroupCounts.get(syncGroup) ?? 0) + 1);
      echarts.connect(syncGroup);
    }

    const unregisterCrosshair =
      hasTemporalSync && crosshairSync
        ? crosshairSync.registerECharts({
            id: resolvedId,
            instance,
            getTemporalData: () => temporalDataRef.current,
            getMaxGapMs: () => syncMaxGapRef.current,
            onSyncHover: (idx, ms, inst) => {
              if (!onSyncHoverRef.current) return false;
              onSyncHoverRef.current(idx, ms, inst);
              return true;
            },
            onSyncClear: (inst) => onSyncClearRef.current?.(inst),
          })
        : undefined;

    const handleAxisPointerEmit = (evt: unknown) => {
      if (!crosshairSync || !hasTemporalSync || applyingOptionRef.current) return;
      const axesInfo = (evt as { axesInfo?: { axisDim?: string; axisIndex?: number; value?: unknown }[] })?.axesInfo;
      if (!axesInfo || axesInfo.length === 0) return;
      const temporal = temporalDataRef.current;
      if (!temporal) return;
      const matchingAxis = axesInfo.find(
        (info) => (info.axisDim ?? 'x') === 'x' && temporal.xAxisIndices.includes(info.axisIndex ?? 0),
      );
      if (!matchingAxis || typeof matchingAxis.value !== 'number') return;
      const idx = Math.round(matchingAxis.value);
      const ms = temporal.axisMs[idx];
      if (Number.isFinite(ms)) {
        crosshairSync.emitTime(resolvedId, ms, temporal.hasTime);
      }
    };
    const handleGlobalOutEmit = () => {
      if (!crosshairSync || !hasTemporalSync) return;
      crosshairSync.clearTime(resolvedId);
    };
    if (hasTemporalSync) {
      instance.on('updateAxisPointer', handleAxisPointerEmit);
      instance.on('globalout', handleGlobalOutEmit);
    }

    registry?.register(
      resolvedId,
      resolvedTitle,
      instance,
      () => optionRef.current,
      () => activeThemeRef.current,
    );

    const handleZoom = (params: DataZoomEventPayload) => {
      if (applyingOptionRef.current || instance.isDisposed()) return;
      try {
        const liveOpt = instance.getOption() as { dataZoom?: unknown };
        const extracted = extractZoomStateFromOption(liveOpt?.dataZoom);
        if (Object.keys(extracted).length > 0) {
          zoomStateRef.current = { ...zoomStateRef.current, ...extracted };
          syncZoomUiState(zoomStateRef.current);
        }
      } catch {
        // Fallback to payload bounds
      }
      const bounds = resolveZoomBounds(params);
      if (bounds) {
        zoomCbRef.current?.(bounds[0], bounds[1]);
      }
      shaderOverlayRef.current?.refresh();
    };
    instance.on('datazoom', handleZoom as unknown as (...args: unknown[]) => void);

    const handleLegendHighlight = (params: unknown) => {
      if (applyingOptionRef.current || instance.isDisposed()) return;
      const seriesName = resolveLegendEventSeriesName(params);
      if (!seriesName) return;
      hoveredLegendSeriesRef.current = seriesName;
      shaderOverlayRef.current?.highlightSeries(instance, seriesName);
    };
    const handleLegendDownplay = (params: unknown) => {
      if (instance.isDisposed()) return;
      const seriesName = resolveLegendEventSeriesName(params);
      if (!seriesName) return;
      if (hoveredLegendSeriesRef.current && hoveredLegendSeriesRef.current !== seriesName) {
        return;
      }
      hoveredLegendSeriesRef.current = null;
      shaderOverlayRef.current?.clearHighlight();
    };
    const handleLegendClear = () => {
      hoveredLegendSeriesRef.current = null;
      shaderOverlayRef.current?.clearHighlight();
    };
    instance.on('highlight', handleLegendHighlight);
    instance.on('downplay', handleLegendDownplay);
    instance.on('legendselectchanged', handleLegendClear);
    instance.on('globalout', handleLegendClear);

    // Apply latest enhanced option (with saved zoom state already injected)
    applyingOptionRef.current = true;
    try {
      instance.setOption(optionRef.current, { notMerge: true, lazyUpdate: false });
      appliedOptionRef.current = optionRef.current;
    } finally {
      applyingOptionRef.current = false;
    }

    readyCbRef.current?.(instance);

    let rafId: number | null = null;
    const observer = new ResizeObserver(() => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (chartRef.current && !chartRef.current.isDisposed()) {
          chartRef.current.resize();
          shaderOverlayRef.current?.refresh();
        }
      });
    });
    observer.observe(el);

    const handleWheel = (e: WheelEvent) => {
      if (!isCartesianRef.current) return;
      const mode = zoomModeRef.current;
      if (mode !== 'x' && mode !== 'xy') return;
      if (e.shiftKey || e.deltaY === 0 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      if (instance.isDisposed()) return;

      const ids = xInsideZoomIdsRef.current;
      if (ids.length === 0) return;

      e.preventDefault();
      if (mode === 'x') e.stopPropagation();

      const xKey = buildZoomKey('x', 0);
      let currentX = zoomStateRef.current[xKey];
      try {
        const liveOpt = instance.getOption() as { dataZoom?: unknown };
        const extracted = extractZoomStateFromOption(liveOpt?.dataZoom);
        if (Object.keys(extracted).length > 0) {
          zoomStateRef.current = { ...zoomStateRef.current, ...extracted };
          if (extracted[xKey]) currentX = extracted[xKey];
        }
      } catch {
        // Fallback to cached ref state
      }

      const factor = wheelDeltaToZoomFactor(e.deltaY, e.deltaMode);
      const nextX = computeScaledWindow(currentX, factor, 'end');
      zoomStateRef.current = { ...zoomStateRef.current, [xKey]: nextX };
      syncZoomUiState(zoomStateRef.current);

      instance.dispatchAction({
        type: 'dataZoom',
        batch: ids.map((dzId) => ({
          dataZoomId: dzId,
          start: nextX.start,
          end: nextX.end,
        })),
      });
    };
    el.addEventListener('wheel', handleWheel, { passive: false, capture: true });

    return () => {
      el.removeEventListener('wheel', handleWheel, { capture: true });
      if (rafId !== null) cancelAnimationFrame(rafId);
      observer.disconnect();
      hoveredLegendSeriesRef.current = null;
      shaderOverlayRef.current?.clearHighlight();
      unregisterCrosshair?.();
      if (hasTemporalSync) {
        instance.off('updateAxisPointer', handleAxisPointerEmit);
        instance.off('globalout', handleGlobalOutEmit);
      }
      instance.off('highlight', handleLegendHighlight);
      instance.off('downplay', handleLegendDownplay);
      instance.off('legendselectchanged', handleLegendClear);
      instance.off('globalout', handleLegendClear);
      registry?.unregister(resolvedId);
      instance.off('datazoom', handleZoom as unknown as (...args: unknown[]) => void);
      if (useNativeConnect && syncGroup) {
        const nextCount = (syncGroupCounts.get(syncGroup) ?? 1) - 1;
        if (nextCount <= 0) {
          syncGroupCounts.delete(syncGroup);
          try {
            echarts.disconnect(syncGroup);
          } catch {
            // Safe ignore if group already empty
          }
        } else {
          syncGroupCounts.set(syncGroup, nextCount);
        }
      }
      if (!instance.isDisposed()) {
        instance.dispose();
      }
      appliedOptionRef.current = null;
      chartRef.current = null;
    };
  }, [activeTheme, syncGroup, hasTemporalSync, crosshairSync, isEmptyState, registry, resolvedId, resolvedTitle, syncZoomUiState]);

  // Apply reactive option updates (including WebSocket ticks) while preserving live X & Y zoom
  useEffect(() => {
    const inst = chartRef.current;
    if (!inst || inst.isDisposed()) return;
    // Always re-read live zoom from instance just before updating so even un-emitted sync zooms persist
    try {
      const liveOpt = inst.getOption() as { dataZoom?: unknown };
      const extracted = extractZoomStateFromOption(liveOpt?.dataZoom);
      if (Object.keys(extracted).length > 0 && isZoomStateActive(extracted)) {
        zoomStateRef.current = { ...zoomStateRef.current, ...extracted };
      }
    } catch {
      // Safe ignore
    }
    const merged = buildZoomEnhancedOption(option, {
      chartId: resolvedId,
      zoomMode,
      savedZoom: zoomStateRef.current,
      theme: activeTheme,
      showSliders: effectiveShowSliders,
      anchorLatestOnWheel: true,
    });
    xInsideZoomIdsRef.current = merged.xInsideZoomIds;
    isCartesianRef.current = merged.isCartesian;
    const nextOption = polishEChartsOption(enhanceLegendHighlightOption(merged.option));
    optionRef.current = nextOption;
    const useNotMerge = shouldUseNotMerge(appliedOptionRef.current, nextOption);
    applyingOptionRef.current = true;
    try {
      inst.setOption(nextOption, { notMerge: useNotMerge, lazyUpdate: false });
      appliedOptionRef.current = nextOption;
      if (hoveredLegendSeriesRef.current) {
        shaderOverlayRef.current?.refresh();
      }
    } finally {
      applyingOptionRef.current = false;
    }
  }, [option, resolvedId, zoomMode, activeTheme, effectiveShowSliders]);

  // Loading overlay syncing with active terminal theme
  useEffect(() => {
    const inst = chartRef.current;
    if (!inst || inst.isDisposed()) return;
    if (loading) {
      inst.showLoading('default', {
        text: 'Updating...',
        color: activeTheme === 'dark' ? '#f59e0b' : '#b45309',
        textColor: activeTheme === 'dark' ? '#b6c0d2' : '#334155',
        maskColor: activeTheme === 'dark' ? 'rgba(9, 11, 16, 0.6)' : 'rgba(248, 250, 252, 0.65)',
        fontFamily: MONO_STACK,
        fontSize: 11,
      });
    } else {
      inst.hideLoading();
    }
  }, [loading, activeTheme]);

  const heightStyle = typeof height === 'number' ? `${height}px` : height;

  if (isEmptyState) {
    return (
      <div
        id={id}
        data-testid={testId}
        data-empty-state="true"
        className={`flex w-full min-w-0 items-center justify-center px-4 text-center font-mono text-[11px] text-[var(--text-muted)] ${
          square ? 'aspect-square' : ''
        } ${className}`}
        style={square ? undefined : { height: heightStyle }}
      >
        {emptyMessage ?? 'No data available.'}
      </div>
    );
  }

  const controlBtnClass = (active = false) =>
    `inline-flex h-[18px] items-center justify-center rounded-[2px] border px-1 font-mono text-[9px] font-medium transition-colors cursor-pointer ${
      active
        ? 'border-[var(--accent-primary)]/70 bg-[var(--accent-primary-soft)] text-[var(--text-primary)]'
        : 'border-transparent text-[var(--text-muted)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-control)] hover:text-[var(--text-primary)]'
    }`;

  return (
    <div
      data-chart-shell={resolvedId}
      data-fullscreen={isFullscreen ? 'true' : 'false'}
      data-zoom-mode={zoomMode}
      data-zoomed={hasZoom ? 'true' : 'false'}
      data-zoom-summary={zoomSummary || 'full'}
      className={
        isFullscreen
          ? 'fixed inset-0 z-[100] flex flex-col bg-[var(--bg-canvas)]/98 p-3 sm:p-4 backdrop-blur-[2px]'
          : 'flex w-full min-w-0 flex-col'
      }
    >
      {/* Slim chart zoom & fullscreen toolbar */}
      <div
        className={`flex h-[26px] shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)]/70 bg-[var(--bg-elevated)]/45 px-2 ${
          isFullscreen ? 'mb-3 rounded-[2px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] h-9 px-3' : ''
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          {isFullscreen && (
            <span className="truncate font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-primary)]">
              {resolvedTitle}
            </span>
          )}
          {hasZoom ? (
            <span className="truncate font-mono text-[9px] tabular-nums text-[var(--accent-primary)]">
              {zoomSummary || 'ZOOMED'}
            </span>
          ) : (
            <span className="font-mono text-[9px] uppercase tracking-[0.06em] text-[var(--text-muted)] hidden sm:inline">
              {zoomMode.toUpperCase()} Zoom
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {enhanced.isCartesian && (
            <>
              {(['xy', 'x', 'y'] as ZoomAxisMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-label={`Set zoom axis mode to ${m.toUpperCase()} for ${resolvedTitle}`}
                  aria-pressed={zoomMode === m}
                  title={`Zoom ${m.toUpperCase()}`}
                  onClick={() => setZoomMode(m)}
                  className={controlBtnClass(zoomMode === m)}
                >
                  {m.toUpperCase()}
                </button>
              ))}
              <span className="mx-0.5 h-3 w-px bg-[var(--border-subtle)]" aria-hidden="true" />
              <button
                type="button"
                aria-label={`Zoom in ${resolvedTitle}`}
                title="Zoom in"
                onClick={() => handleZoomStep('in')}
                className={controlBtnClass(false)}
              >
                <Plus className="h-3 w-3" />
              </button>
              <button
                type="button"
                aria-label={`Zoom out ${resolvedTitle}`}
                title="Zoom out"
                onClick={() => handleZoomStep('out')}
                className={controlBtnClass(false)}
              >
                <Minus className="h-3 w-3" />
              </button>
              <button
                type="button"
                aria-label={`Toggle zoom sliders for ${resolvedTitle}`}
                aria-pressed={effectiveShowSliders}
                title="Toggle H/V zoom sliders"
                onClick={() => setSlidersOpen((v) => !v)}
                className={controlBtnClass(effectiveShowSliders)}
              >
                <SlidersHorizontal className="h-2.5 w-2.5" />
              </button>
              <button
                type="button"
                aria-label={`Reset zoom for ${resolvedTitle}`}
                title="Reset zoom"
                disabled={!hasZoom}
                onClick={handleResetZoom}
                className={`${controlBtnClass(false)} disabled:opacity-35 disabled:pointer-events-none`}
              >
                <RotateCcw className="h-2.5 w-2.5" />
              </button>
              <span className="mx-0.5 h-3 w-px bg-[var(--border-subtle)]" aria-hidden="true" />
            </>
          )}
          <button
            type="button"
            aria-label={isFullscreen ? `Exit fullscreen for ${resolvedTitle}` : `Expand ${resolvedTitle} to fullscreen`}
            title={isFullscreen ? 'Exit fullscreen (Esc)' : 'Expand to fullscreen'}
            onClick={() => setIsFullscreen((v) => !v)}
            className={controlBtnClass(isFullscreen)}
          >
            {isFullscreen ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
          </button>
        </div>
      </div>

      {/* Canvas wrapper — natural aspect ratio inline and full widescreen viewport in fullscreen */}
      <div
        className={
          isFullscreen
            ? 'relative flex flex-1 min-h-0 w-full items-stretch justify-stretch'
            : 'relative w-full min-w-0'
        }
      >
        <div
          ref={containerRef}
          id={id}
          data-testid={testId}
          data-theme={activeTheme}
          data-sync-group={syncGroup || undefined}
          data-crosshair-synced={hasTemporalSync ? 'true' : undefined}
          data-chart-canvas="true"
          data-zoom-mode={zoomMode}
          data-zoomed={hasZoom ? 'true' : 'false'}
          data-zoom-summary={zoomSummary || 'full'}
          className={
            isFullscreen
              ? 'h-full w-full min-h-0 min-w-0 border border-[var(--border-strong)] bg-[var(--bg-panel)]'
              : `w-full min-w-0 ${square ? 'aspect-square' : ''} ${className}`
          }
          style={
            isFullscreen
              ? { width: '100%', height: 'calc(100vh - 96px)' }
              : square
                ? undefined
                : { height: heightStyle }
          }
        />
        <LegendShaderOverlay ref={shaderOverlayRef} />
      </div>
    </div>
  );
};
