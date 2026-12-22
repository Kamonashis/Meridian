import type { ThemeMode } from '../quant/types';

export const TERMINAL_MONO_STACK = '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

export interface TerminalTokens {
  bgSeam: string;
  bgCanvas: string;
  bgPanel: string;
  bgElevated: string;
  bgControl: string;
  bgHover: string;
  bgActive: string;
  borderSubtle: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accentPrimary: string;
  accentPrimarySoft: string;
  pos: string;
  posSoft: string;
  neg: string;
  negSoft: string;
  warn: string;
  warnSoft: string;
  series: [string, string, string, string, string, string];
  splitLine: string;
  crosshair: string;
  regimeLowBg: string;
  regimeStressBg: string;
}

export const TERMINAL_TOKENS: Record<ThemeMode, TerminalTokens> = {
  dark: {
    bgSeam: '#1A1E26',
    bgCanvas: '#08090B',
    bgPanel: '#0D0F12',
    bgElevated: '#12151A',
    bgControl: '#161A21',
    bgHover: '#1B2029',
    bgActive: '#222834',
    borderSubtle: '#1C2029',
    borderStrong: '#2C3340',
    textPrimary: '#ECEFF4',
    textSecondary: '#8E98A8',
    textMuted: '#596273',
    accentPrimary: '#E5A00D',
    accentPrimarySoft: 'rgba(229, 160, 13, 0.12)',
    pos: '#12B886',
    posSoft: 'rgba(18, 184, 134, 0.12)',
    neg: '#F04452',
    negSoft: 'rgba(240, 68, 82, 0.12)',
    warn: '#F59E0B',
    warnSoft: 'rgba(245, 158, 11, 0.12)',
    series: ['#ECEFF4', '#3B82F6', '#E5A00D', '#22B8CF', '#A78BFA', '#F04452'],
    splitLine: 'rgba(255, 255, 255, 0.05)',
    crosshair: 'rgba(229, 160, 13, 0.45)',
    regimeLowBg: 'rgba(18, 184, 134, 0.05)',
    regimeStressBg: 'rgba(240, 68, 82, 0.08)',
  },
  light: {
    bgSeam: '#DCDFE6',
    bgCanvas: '#EBEEF2',
    bgPanel: '#FFFFFF',
    bgElevated: '#F6F7F9',
    bgControl: '#EEF0F4',
    bgHover: '#F1F3F7',
    bgActive: '#E3E7EE',
    borderSubtle: '#E2E5EC',
    borderStrong: '#C5CCD8',
    textPrimary: '#0F1218',
    textSecondary: '#4E5869',
    textMuted: '#7E889B',
    accentPrimary: '#B4690E',
    accentPrimarySoft: 'rgba(180, 105, 14, 0.10)',
    pos: '#0B7A4B',
    posSoft: 'rgba(11, 122, 75, 0.10)',
    neg: '#C92A3E',
    negSoft: 'rgba(201, 42, 62, 0.10)',
    warn: '#B45309',
    warnSoft: 'rgba(180, 83, 9, 0.10)',
    series: ['#0F1218', '#1D4ED8', '#B4690E', '#0E7490', '#6D28D9', '#C92A3E'],
    splitLine: 'rgba(15, 18, 24, 0.06)',
    crosshair: 'rgba(180, 105, 14, 0.45)',
    regimeLowBg: 'rgba(11, 122, 75, 0.05)',
    regimeStressBg: 'rgba(201, 42, 62, 0.07)',
  },
};

export function getDivergingHeatmapPalette(theme: ThemeMode): string[] {
  return theme === 'dark'
    ? ['#7A1E2A', '#A82A3B', '#5A222C', '#181C24', '#164A3B', '#0E7557', '#0D8A65']
    : ['#E88A92', '#F2B0B5', '#F8D8DA', '#F3F4F6', '#CBE9DA', '#8AD0B4', '#50AC8A'];
}

export function getTerminalXAxisDefaults(theme: ThemeMode) {
  const t = TERMINAL_TOKENS[theme];
  return {
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: {
      color: t.textMuted,
      fontFamily: TERMINAL_MONO_STACK,
      fontSize: 10,
      margin: 6,
    },
    splitLine: {
      show: false,
    },
    axisPointer: {
      lineStyle: { color: t.crosshair, width: 1, type: 'dashed' as const },
      label: {
        backgroundColor: t.bgActive,
        borderColor: t.borderStrong,
        borderWidth: 1,
        color: t.textPrimary,
        fontFamily: TERMINAL_MONO_STACK,
        fontSize: 10,
        padding: [3, 6],
        borderRadius: 2,
      },
    },
  };
}

export function getRightYAxisDefaults(theme: ThemeMode, position: 'left' | 'right' = 'right') {
  const t = TERMINAL_TOKENS[theme];
  return {
    position,
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: {
      color: t.textSecondary,
      fontFamily: TERMINAL_MONO_STACK,
      fontSize: 10,
      margin: 6,
    },
    splitLine: {
      show: true,
      lineStyle: { color: t.splitLine, width: 1, type: 'dashed' as const },
    },
    axisPointer: {
      lineStyle: { color: t.crosshair, width: 1, type: 'dashed' as const },
      label: {
        backgroundColor: t.bgActive,
        borderColor: t.borderStrong,
        borderWidth: 1,
        color: t.textPrimary,
        fontFamily: TERMINAL_MONO_STACK,
        fontSize: 10,
        padding: [3, 6],
        borderRadius: 2,
      },
    },
  };
}

export function getMinimalDataZoom(theme: ThemeMode, xAxisIndex: number | number[] = 0, extra?: Record<string, unknown>) {
  const t = TERMINAL_TOKENS[theme];
  return {
    type: 'slider' as const,
    xAxisIndex,
    height: 18,
    bottom: 2,
    borderColor: t.borderSubtle,
    backgroundColor: 'transparent',
    fillerColor: theme === 'dark' ? 'rgba(236, 239, 244, 0.08)' : 'rgba(15, 18, 24, 0.07)',
    handleSize: '100%',
    handleIcon: 'path://M-1,-10L1,-10L1,10L-1,10Z',
    handleStyle: {
      color: t.borderStrong,
      borderColor: t.textSecondary,
      borderWidth: 0.5,
    },
    moveHandleSize: 0,
    dataBackground: {
      lineStyle: { color: t.borderStrong, width: 0.8 },
      areaStyle: { color: theme === 'dark' ? 'rgba(142, 152, 168, 0.08)' : 'rgba(78, 88, 105, 0.08)' },
    },
    selectedDataBackground: {
      lineStyle: { color: t.accentPrimary, width: 0.9 },
      areaStyle: { color: t.accentPrimarySoft },
    },
    textStyle: {
      color: t.textMuted,
      fontFamily: TERMINAL_MONO_STACK,
      fontSize: 9,
    },
    emphasis: {
      handleStyle: {
        color: t.accentPrimary,
        borderColor: t.accentPrimary,
      },
    },
    ...extra,
  };
}

export interface TooltipFormatterEntry {
  seriesName?: string;
  color?: string | { colorStops?: { color: string }[] };
  value?: unknown;
  axisValueLabel?: string;
  axisValue?: string | number;
  name?: string;
  marker?: string;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function resolveSwatchColor(color: TooltipFormatterEntry['color'], fallback: string): string {
  if (typeof color === 'string') return color;
  if (color && Array.isArray(color.colorStops) && color.colorStops[0]?.color) {
    return color.colorStops[0].color;
  }
  return fallback;
}

function defaultFormatTooltipValue(val: unknown): string {
  if (Array.isArray(val)) {
    const last = val[val.length - 1];
    return typeof last === 'number' && Number.isFinite(last) ? last.toFixed(2) : String(last ?? '—');
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return '—';
    const abs = Math.abs(val);
    if (abs >= 1e9) return `${(val / 1e9).toFixed(2)}B`;
    if (abs >= 1e6) return `${(val / 1e6).toFixed(2)}M`;
    if (abs >= 1e4) return val.toLocaleString('en-US', { maximumFractionDigits: 2 });
    if (abs >= 1) return val.toFixed(2);
    return val.toFixed(4);
  }
  return val === null || val === undefined ? '—' : String(val);
}

/**
 * Shared institutional HTML tooltip builder with crisp 6px square swatches,
 * hairline timestamp header, and right-aligned tabular monospace values.
 */
export function buildTerminalTooltip(
  theme: ThemeMode,
  valueFormatter?: (val: unknown, seriesName: string, entry: TooltipFormatterEntry) => string,
  headerFormatter?: (entries: TooltipFormatterEntry[]) => string,
) {
  const t = TERMINAL_TOKENS[theme];
  return (rawParams: TooltipFormatterEntry | TooltipFormatterEntry[]) => {
    const entries = Array.isArray(rawParams) ? rawParams : [rawParams];
    if (entries.length === 0) return '';
    const rawHeader = headerFormatter
      ? headerFormatter(entries)
      : String(entries[0].axisValueLabel ?? entries[0].axisValue ?? entries[0].name ?? '');
    const headerHtml = rawHeader
      ? `<div style="font-size:10px;text-transform:uppercase;letter-spacing:0.06em;color:${t.textMuted};padding-bottom:5px;margin-bottom:5px;border-bottom:1px solid ${t.borderSubtle};white-space:nowrap;">${escapeHtml(rawHeader)}</div>`
      : '';

    const rowsHtml = entries
      .map((entry) => {
        const sName = entry.seriesName ?? '';
        const swatch = resolveSwatchColor(entry.color, t.accentPrimary);
        const formatted = valueFormatter
          ? valueFormatter(entry.value, sName, entry)
          : defaultFormatTooltipValue(entry.value);
        return (
          `<div style="display:flex;align-items:center;justify-content:space-between;gap:14px;line-height:1.55;">` +
          `<span style="display:flex;align-items:center;gap:6px;font-size:11px;color:${t.textSecondary};white-space:nowrap;">` +
          `<span style="display:inline-block;width:6px;height:6px;border-radius:1px;background:${escapeHtml(swatch)};flex-shrink:0;"></span>` +
          `${escapeHtml(sName)}` +
          `</span>` +
          `<span style="font-family:${TERMINAL_MONO_STACK};font-size:11px;font-weight:500;font-variant-numeric:tabular-nums;color:${t.textPrimary};white-space:nowrap;">${escapeHtml(formatted)}</span>` +
          `</div>`
        );
      })
      .join('');

    return (
      `<div style="background:${t.bgElevated};border:1px solid ${t.borderStrong};border-radius:3px;padding:8px 10px;` +
      `box-shadow:0 8px 24px rgba(0,0,0,${theme === 'dark' ? '0.45' : '0.14'});font-family:${TERMINAL_MONO_STACK};min-width:140px;">` +
      `${headerHtml}${rowsHtml}</div>`
    );
  };
}

/**
 * Centralized ECharts base option calibrated for Swiss Instrument Terminal chrome.
 */
export function getTerminalChartBase(theme: ThemeMode, opts?: { hasLeftAxis?: boolean; hasZoom?: boolean }) {
  const t = TERMINAL_TOKENS[theme];
  return {
    backgroundColor: 'transparent',
    color: [...t.series],
    textStyle: {
      fontFamily: TERMINAL_MONO_STACK,
      fontSize: 10,
      color: t.textSecondary,
    },
    grid: {
      top: 14,
      left: opts?.hasLeftAxis ? 52 : 12,
      right: 56,
      bottom: opts?.hasZoom ? 44 : 24,
      containLabel: false,
    },
    tooltip: {
      trigger: 'axis' as const,
      confine: true,
      backgroundColor: 'transparent',
      borderWidth: 0,
      padding: 0,
      extraCssText: 'box-shadow:none;',
      axisPointer: {
        type: 'cross' as const,
        lineStyle: { color: t.crosshair, width: 1, type: 'dashed' as const },
        crossStyle: { color: t.crosshair, width: 1, type: 'dashed' as const },
        label: {
          backgroundColor: t.bgActive,
          borderColor: t.borderStrong,
          borderWidth: 1,
          color: t.textPrimary,
          fontFamily: TERMINAL_MONO_STACK,
          fontSize: 10,
          padding: [3, 6],
          borderRadius: 2,
        },
      },
      formatter: buildTerminalTooltip(theme),
    },
  };
}
