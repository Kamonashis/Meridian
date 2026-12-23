import React, { createContext, useContext, useMemo, useRef } from 'react';
import * as echarts from 'echarts';
import type { ECharts, EChartsCoreOption } from 'echarts';
import type { ThemeMode } from '../lib/quant/types';
import { ECHARTS_THEME_NAMES, ensureTerminalThemesRegistered } from '../components/charts/SyncedChart';

export interface CapturedChart {
  id: string;
  title: string;
  dataUrl: string;
  width: number;
  height: number;
}

interface RegistryEntry {
  id: string;
  title: string;
  instance?: ECharts;
  getOption?: () => EChartsCoreOption;
  getTheme: () => ThemeMode;
  captureCanvas?: () => { dataUrl: string; width: number; height: number } | null;
  order: number;
}

export interface ChartRegistryApi {
  register: (
    id: string,
    title: string,
    instance: ECharts,
    getOption: () => EChartsCoreOption,
    getTheme: () => ThemeMode,
  ) => void;
  registerCanvas: (
    id: string,
    title: string,
    captureCanvas: () => { dataUrl: string; width: number; height: number } | null,
    getTheme: () => ThemeMode,
  ) => void;
  unregister: (id: string) => void;
  getRegisteredCount: () => number;
  getRegisteredTitles: () => string[];
  captureWorkspaceCharts: (printTheme: ThemeMode) => CapturedChart[];
}

const ChartRegistryContext = createContext<ChartRegistryApi | null>(null);

const LIGHT_COLOR_MAP: Record<string, string> = {
  '#eef2f7': '#0f172a',
  '#f8fafc': '#0f172a',
  '#b6c0d2': '#334155',
  '#94a3b8': '#475569',
  '#7c879b': '#475569',
  '#64748b': '#475569',
  '#1f2636': '#cbd5e1',
  '#2a3449': '#cbd5e1',
  '#0d1119': '#ffffff',
  '#11151e': '#f8fafc',
  '#f59e0b': '#b45309',
  '#06b6d4': '#0e7490',
  '#10b981': '#047857',
  '#f43f5e': '#be123c',
  '#818cf8': '#4338ca',
  '#a78bfa': '#6d28d9',
};

const DARK_COLOR_MAP: Record<string, string> = {
  '#0f172a': '#eef2f7',
  '#334155': '#b6c0d2',
  '#475569': '#94a3b8',
  '#cbd5e1': '#2a3449',
  '#ffffff': '#0d1119',
  '#b45309': '#f59e0b',
  '#0e7490': '#06b6d4',
  '#047857': '#10b981',
  '#be123c': '#f43f5e',
};

/**
 * Recursively adapts hardcoded dark/light hex colors inside an ECharts option
 * when snapshotting a chart into a contrasting PDF export theme.
 */
function adaptOptionColors(node: unknown, targetTheme: ThemeMode, depth = 0): unknown {
  if (depth > 8 || node === null || node === undefined) return node;
  if (typeof node === 'function') return node;
  if (typeof node === 'string') {
    const lower = node.trim().toLowerCase();
    const map = targetTheme === 'light' ? LIGHT_COLOR_MAP : DARK_COLOR_MAP;
    if (map[lower]) return map[lower];
    if (targetTheme === 'light' && lower.includes('148, 163, 184')) {
      return 'rgba(100, 116, 139, 0.22)';
    }
    if (targetTheme === 'light' && (lower.includes('rgba(13, 17, 25') || lower.includes('rgba(9, 11, 16'))) {
      return 'rgba(255, 255, 255, 0.96)';
    }
    return node;
  }
  if (Array.isArray(node)) {
    return node.map((item) => adaptOptionColors(item, targetTheme, depth + 1));
  }
  if (typeof node === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      // Never mutate raw data arrays for performance
      if (k === 'data' && Array.isArray(v) && v.length > 60) {
        out[k] = v;
      } else {
        out[k] = adaptOptionColors(v, targetTheme, depth + 1);
      }
    }
    return out;
  }
  return node;
}

/**
 * Renders an ECharts option offscreen to a 2x PNG data URL without touching live DOM charts.
 */
export function renderOptionToDataUrl(
  option: EChartsCoreOption,
  width: number,
  height: number,
  theme: ThemeMode,
): string | null {
  if (typeof document === 'undefined') return null;
  ensureTerminalThemesRegistered();
  const w = Math.max(320, Math.min(1400, Math.round(width || 720)));
  const h = Math.max(160, Math.min(800, Math.round(height || 260)));
  const div = document.createElement('div');
  div.style.cssText = `position:fixed;left:-99999px;top:0;width:${w}px;height:${h}px;visibility:hidden;pointer-events:none;`;
  document.body.appendChild(div);
  let inst: ECharts | null = null;
  try {
    inst = echarts.init(div, ECHARTS_THEME_NAMES[theme], {
      renderer: 'canvas',
      devicePixelRatio: 2,
      width: w,
      height: h,
    });
    const bg = theme === 'light' ? '#ffffff' : '#0d1119';
    inst.setOption({ ...option, animation: false, backgroundColor: bg }, { notMerge: true, lazyUpdate: false });
    return inst.getDataURL({
      type: 'png',
      pixelRatio: 2,
      backgroundColor: bg,
      excludeComponents: ['toolbox'],
    });
  } catch {
    return null;
  } finally {
    if (inst && !inst.isDisposed()) inst.dispose();
    div.remove();
  }
}

export const ChartRegistryProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const mapRef = useRef<Map<string, RegistryEntry>>(new Map());
  const seqRef = useRef(0);

  const api = useMemo<ChartRegistryApi>(() => ({
    register: (id, title, instance, getOption, getTheme) => {
      const prev = mapRef.current.get(id);
      mapRef.current.set(id, {
        id,
        title,
        instance,
        getOption,
        getTheme,
        order: prev?.order ?? ++seqRef.current,
      });
    },
    registerCanvas: (id, title, captureCanvas, getTheme) => {
      const prev = mapRef.current.get(id);
      mapRef.current.set(id, {
        id,
        title,
        captureCanvas,
        getTheme,
        order: prev?.order ?? ++seqRef.current,
      });
    },
    unregister: (id) => {
      mapRef.current.delete(id);
    },
    getRegisteredCount: () => {
      let count = 0;
      for (const entry of mapRef.current.values()) {
        if (entry.captureCanvas) count += 1;
        else if (entry.instance && !entry.instance.isDisposed()) count += 1;
      }
      return count;
    },
    getRegisteredTitles: () => {
      return Array.from(mapRef.current.values())
        .filter((e) => e.captureCanvas || (e.instance && !e.instance.isDisposed()))
        .sort((a, b) => a.order - b.order)
        .map((e) => e.title);
    },
    captureWorkspaceCharts: (printTheme) => {
      const entries = Array.from(mapRef.current.values())
        .filter((e) => e.captureCanvas || (e.instance && !e.instance.isDisposed()))
        .sort((a, b) => a.order - b.order);

      const bg = printTheme === 'light' ? '#ffffff' : '#0d1119';
      const captured: CapturedChart[] = [];

      for (const entry of entries) {
        if (entry.captureCanvas) {
          try {
            const shot = entry.captureCanvas();
            if (shot && shot.width > 0 && shot.height > 0 && shot.dataUrl.startsWith('data:image/png')) {
              captured.push({ id: entry.id, title: entry.title, dataUrl: shot.dataUrl, width: shot.width, height: shot.height });
            }
          } catch {
            // Skip failed canvas capture
          }
          continue;
        }
        const inst = entry.instance;
        if (!inst) continue;
        const w = inst.getWidth();
        const h = inst.getHeight();
        if (w <= 0 || h <= 0) continue;

        let dataUrl: string | null = null;
        if (entry.getTheme() === printTheme) {
          try {
            dataUrl = inst.getDataURL({
              type: 'png',
              pixelRatio: 2,
              backgroundColor: bg,
              excludeComponents: ['toolbox'],
            });
          } catch {
            dataUrl = null;
          }
        } else if (entry.getOption) {
          const printOpt = adaptOptionColors(entry.getOption(), printTheme) as EChartsCoreOption;
          dataUrl = renderOptionToDataUrl(printOpt, w, h, printTheme);
        }

        if (dataUrl && dataUrl.startsWith('data:image/png')) {
          captured.push({ id: entry.id, title: entry.title, dataUrl, width: w, height: h });
        }
      }

      return captured;
    },
  }), []);

  return (
    <ChartRegistryContext.Provider value={api}>
      {children}
    </ChartRegistryContext.Provider>
  );
};

export function useChartRegistry(): ChartRegistryApi | null {
  return useContext(ChartRegistryContext);
}
