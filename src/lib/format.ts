import { ThemeMode } from './quant/types';

export function fmtNum(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return v.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function fmtPct(v: number | null | undefined, digits = 2, signed = false): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const pct = v * 100;
  const sign = signed && pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(digits)}%`;
}

export function fmtBps(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${v.toFixed(digits)} bps`;
}

export function fmtCompact(v: number | null | undefined, prefix = ''): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (abs >= 1e12) return `${sign}${prefix}${(abs / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${sign}${prefix}${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}${prefix}${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}${prefix}${(abs / 1e3).toFixed(1)}K`;
  return `${sign}${prefix}${abs.toFixed(2)}`;
}

export function fmtPrice(v: number | null | undefined, currency = 'USD'): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const sym = currency === 'USD' ? '$' : currency === 'INR' ? '₹' : currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : currency === 'JPY' ? '¥' : '';
  const digits = Math.abs(v) >= 1000 ? 2 : Math.abs(v) >= 1 ? 2 : 4;
  return `${sym}${v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function getChartPalette(theme: ThemeMode) {
  if (theme === 'dark') {
    return {
      text: '#b6c0d2',
      axis: '#7c879b',
      grid: 'rgba(148, 163, 184, 0.08)',
      border: '#1f2636',
      panelBg: '#11151e',
      tooltipBg: 'rgba(13, 17, 25, 0.96)',
      tooltipBorder: '#2a3449',
      tooltipText: '#eef2f7',
      amber: '#f59e0b',
      cyan: '#06b6d4',
      emerald: '#10b981',
      rose: '#f43f5e',
      indigo: '#818cf8',
      violet: '#a78bfa',
      slate: '#64748b',
      up: '#10b981',
      down: '#f43f5e',
      crosshair: '#94a3b8',
      regimeLow: 'rgba(16, 185, 129, 0.07)',
      regimeNormal: 'rgba(148, 163, 184, 0.03)',
      regimeHigh: 'rgba(244, 63, 94, 0.11)',
    };
  }
  return {
    text: '#334155',
    axis: '#475569',
    grid: 'rgba(100, 116, 139, 0.16)',
    border: '#cbd5e1',
    panelBg: '#ffffff',
    tooltipBg: 'rgba(255, 255, 255, 0.98)',
    tooltipBorder: '#cbd5e1',
    tooltipText: '#0f172a',
    amber: '#b45309',
    cyan: '#0e7490',
    emerald: '#047857',
    rose: '#be123c',
    indigo: '#4338ca',
    violet: '#6d28d9',
    slate: '#64748b',
    up: '#047857',
    down: '#be123c',
    crosshair: '#475569',
    regimeLow: 'rgba(4, 120, 87, 0.08)',
    regimeNormal: 'rgba(100, 116, 139, 0.04)',
    regimeHigh: 'rgba(190, 18, 60, 0.09)',
  };
}

export function baseAxisStyle(theme: ThemeMode) {
  const p = getChartPalette(theme);
  return {
    axisLine: { lineStyle: { color: p.border } },
    axisTick: { lineStyle: { color: p.border } },
    axisLabel: {
      color: p.axis,
      fontFamily: 'JetBrains Mono, ui-monospace, monospace',
      fontSize: 10,
    },
    splitLine: { lineStyle: { color: p.grid, type: 'dashed' as const } },
  };
}

export function baseTooltipStyle(theme: ThemeMode) {
  const p = getChartPalette(theme);
  return {
    backgroundColor: p.tooltipBg,
    borderColor: p.tooltipBorder,
    borderWidth: 1,
    padding: [8, 10],
    textStyle: {
      color: p.tooltipText,
      fontFamily: 'JetBrains Mono, ui-monospace, monospace',
      fontSize: 11,
    },
    axisPointer: {
      lineStyle: { color: p.crosshair, width: 1, type: 'dashed' as const },
      crossStyle: { color: p.crosshair, width: 1, type: 'dashed' as const },
      label: {
        backgroundColor: theme === 'dark' ? '#1f2937' : '#0f172a',
        color: '#f8fafc',
        fontFamily: 'JetBrains Mono, ui-monospace, monospace',
        fontSize: 10,
      },
    },
  };
}
