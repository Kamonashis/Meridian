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
      text: '#ECEFF4',
      axis: '#8E98A8',
      grid: 'rgba(255, 255, 255, 0.05)',
      border: '#1C2029',
      panelBg: '#0D0F12',
      tooltipBg: '#12151A',
      tooltipBorder: '#2C3340',
      tooltipText: '#ECEFF4',
      amber: '#E5A00D',
      cyan: '#22B8CF',
      emerald: '#12B886',
      rose: '#F04452',
      indigo: '#3B82F6',
      violet: '#A78BFA',
      slate: '#596273',
      up: '#12B886',
      down: '#F04452',
      crosshair: 'rgba(229, 160, 13, 0.45)',
      regimeLow: 'rgba(18, 184, 134, 0.05)',
      regimeNormal: 'rgba(255, 255, 255, 0.015)',
      regimeHigh: 'rgba(240, 68, 82, 0.08)',
    };
  }
  return {
    text: '#0F1218',
    axis: '#4E5869',
    grid: 'rgba(15, 18, 24, 0.06)',
    border: '#E2E5EC',
    panelBg: '#FFFFFF',
    tooltipBg: '#F6F7F9',
    tooltipBorder: '#C5CCD8',
    tooltipText: '#0F1218',
    amber: '#B4690E',
    cyan: '#0E7490',
    emerald: '#0B7A4B',
    rose: '#C92A3E',
    indigo: '#1D4ED8',
    violet: '#6D28D9',
    slate: '#7E889B',
    up: '#0B7A4B',
    down: '#C92A3E',
    crosshair: 'rgba(180, 105, 14, 0.45)',
    regimeLow: 'rgba(11, 122, 75, 0.05)',
    regimeNormal: 'rgba(15, 18, 24, 0.015)',
    regimeHigh: 'rgba(201, 42, 62, 0.07)',
  };
}

export function baseAxisStyle(theme: ThemeMode) {
  const p = getChartPalette(theme);
  return {
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: {
      color: p.axis,
      fontFamily: '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
      fontSize: 10,
      margin: 6,
    },
    splitLine: { lineStyle: { color: p.grid, type: 'dashed' as const, width: 1 } },
  };
}

export function baseTooltipStyle(theme: ThemeMode) {
  const p = getChartPalette(theme);
  return {
    backgroundColor: p.tooltipBg,
    borderColor: p.tooltipBorder,
    borderWidth: 1,
    padding: [8, 10],
    extraCssText: `border-radius:3px;box-shadow:0 8px 24px rgba(0,0,0,${theme === 'dark' ? '0.45' : '0.14'});`,
    textStyle: {
      color: p.tooltipText,
      fontFamily: '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
      fontSize: 11,
    },
    axisPointer: {
      lineStyle: { color: p.crosshair, width: 1, type: 'dashed' as const },
      crossStyle: { color: p.crosshair, width: 1, type: 'dashed' as const },
      label: {
        backgroundColor: theme === 'dark' ? '#222834' : '#E3E7EE',
        borderColor: p.tooltipBorder,
        borderWidth: 1,
        color: p.tooltipText,
        fontFamily: '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: 10,
        padding: [3, 6],
        borderRadius: 2,
      },
    },
  };
}
