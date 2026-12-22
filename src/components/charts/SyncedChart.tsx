import React, { useEffect, useId, useRef, useState } from 'react';
import * as echarts from 'echarts';
import type { ECharts, EChartsCoreOption } from 'echarts';
import { ThemeMode } from '../../lib/quant/types';
import { useChartRegistry } from '../../providers/ChartRegistryProvider';

export const MASTER_SYNC_GROUP = 'master-sync';

export const ECHARTS_THEME_NAMES: Record<ThemeMode, string> = {
  dark: 'meridian-dark',
  light: 'meridian-light',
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

export interface SyncedChartProps {
  option: EChartsCoreOption;
  height?: number | string;
  /** ECharts connection group name. Pass `"master-sync"` (via `MASTER_SYNC_GROUP`) to sync crosshairs and zoom. */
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
  /** Human-readable chart title used in exported PDF tear-sheets. */
  exportTitle?: string;
  id?: string;
  className?: string;
  testId?: string;
}

/**
 * Reusable Apache ECharts wrapper for Meridian Quant Terminal:
 * - Registers & switches `meridian-dark` / `meridian-light` themes dynamically while preserving zoom state
 * - Connects to `echarts.connect('master-sync')` for synchronized crosshairs, tooltips, and linked zoom sliders
 * - Registers live instance with `ChartRegistryProvider` for crisp 2x native PNG export (zero re-renders)
 * - Throttled `ResizeObserver` via `requestAnimationFrame` for zero-jank desktop & mobile container reflow
 */
export const SyncedChart: React.FC<SyncedChartProps> = ({
  option,
  height = 240,
  syncGroup,
  theme,
  loading = false,
  emptyMessage,
  onDataZoom,
  onChartReady,
  chartId,
  exportTitle,
  id,
  className = '',
  testId,
}) => {
  const autoId = useId();
  const registry = useChartRegistry();
  const resolvedId = chartId || testId || autoId;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<ECharts | null>(null);
  const optionRef = useRef<EChartsCoreOption>(option);
  const zoomCbRef = useRef(onDataZoom);
  const readyCbRef = useRef(onChartReady);
  const lastZoomRef = useRef<[number, number] | null>(null);

  const [docTheme, setDocTheme] = useState<ThemeMode>(readDocumentTheme);
  const activeTheme: ThemeMode = theme ?? docTheme;
  const activeThemeRef = useRef<ThemeMode>(activeTheme);

  optionRef.current = option;
  zoomCbRef.current = onDataZoom;
  readyCbRef.current = onChartReady;
  activeThemeRef.current = activeTheme;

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

  // Initialize / re-initialize ECharts instance on theme or syncGroup change
  useEffect(() => {
    const el = containerRef.current;
    if (!el || emptyMessage) return;

    ensureTerminalThemesRegistered();

    const instance = echarts.init(el, ECHARTS_THEME_NAMES[activeTheme], {
      renderer: 'canvas',
      devicePixelRatio: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1,
    });
    chartRef.current = instance;

    if (syncGroup) {
      instance.group = syncGroup;
      syncGroupCounts.set(syncGroup, (syncGroupCounts.get(syncGroup) ?? 0) + 1);
      echarts.connect(syncGroup);
    }

    const rawTitle = (optionRef.current as { title?: { text?: string } | { text?: string }[] })?.title;
    const inferredTitle = Array.isArray(rawTitle) ? rawTitle[0]?.text : rawTitle?.text;
    const resolvedTitle = exportTitle || inferredTitle || testId || resolvedId;

    registry?.register(
      resolvedId,
      resolvedTitle,
      instance,
      () => optionRef.current,
      () => activeThemeRef.current,
    );

    const handleZoom = (params: DataZoomEventPayload) => {
      const bounds = resolveZoomBounds(params);
      if (!bounds) return;
      lastZoomRef.current = bounds;
      zoomCbRef.current?.(bounds[0], bounds[1]);
    };
    instance.on('datazoom', handleZoom as unknown as (...args: unknown[]) => void);

    // Apply latest option immediately on mount / theme switch
    instance.setOption(optionRef.current, { notMerge: true, lazyUpdate: false });

    // Preserve active zoom window across dynamic theme switches
    const savedZoom = lastZoomRef.current;
    if (savedZoom && (savedZoom[0] > 0 || savedZoom[1] < 100)) {
      try {
        instance.dispatchAction({
          type: 'dataZoom',
          start: savedZoom[0],
          end: savedZoom[1],
        });
      } catch {
        // Ignore if this chart option has no dataZoom component
      }
    }

    readyCbRef.current?.(instance);

    let rafId: number | null = null;
    const observer = new ResizeObserver(() => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (chartRef.current && !chartRef.current.isDisposed()) {
          chartRef.current.resize();
        }
      });
    });
    observer.observe(el);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      observer.disconnect();
      registry?.unregister(resolvedId);
      instance.off('datazoom', handleZoom as unknown as (...args: unknown[]) => void);
      if (syncGroup) {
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
      chartRef.current = null;
    };
  }, [activeTheme, syncGroup, emptyMessage, registry, resolvedId, exportTitle, testId]);

  // Apply reactive option updates without tearing down instance
  useEffect(() => {
    const inst = chartRef.current;
    if (!inst || inst.isDisposed()) return;
    inst.setOption(option, { notMerge: true, lazyUpdate: true });
  }, [option]);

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

  if (emptyMessage) {
    return (
      <div
        id={id}
        data-testid={testId}
        className={`flex w-full min-w-0 items-center justify-center font-mono text-xs t-text-muted ${className}`}
        style={{ height: heightStyle }}
      >
        {emptyMessage}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      id={id}
      data-testid={testId}
      data-theme={activeTheme}
      data-sync-group={syncGroup || undefined}
      className={`w-full min-w-0 ${className}`}
      style={{ height: heightStyle }}
    />
  );
};
