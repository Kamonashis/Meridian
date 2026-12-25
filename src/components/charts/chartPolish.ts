import type { EChartsCoreOption } from 'echarts';

type AnyRecord = Record<string, unknown>;

function toArray<T>(val: T | T[] | undefined | null): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val : [val];
}

function hasFiniteNumber(val: unknown): boolean {
  if (typeof val === 'number') return Number.isFinite(val);
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed || trimmed === '-' || trimmed === '—') return false;
    const n = Number(trimmed);
    return Number.isFinite(n);
  }
  if (Array.isArray(val)) {
    // Check tuple coordinates (e.g. [x, y], [date, val], [open, close, low, high], [x, y, z])
    for (let i = 0; i < val.length; i++) {
      const elem = val[i];
      if (typeof elem === 'number' && Number.isFinite(elem)) return true;
    }
    return false;
  }
  if (val && typeof val === 'object') {
    const rec = val as AnyRecord;
    if ('value' in rec) return hasFiniteNumber(rec.value);
    if ('children' in rec && Array.isArray(rec.children) && rec.children.length > 0) return true;
    if ('target' in rec && 'source' in rec) return true;
  }
  return false;
}

const STRUCTURAL_SERIES_TYPES = new Set(['graph', 'sankey', 'tree', 'treemap', 'sunburst', 'custom', 'map']);

/**
 * Detects whether an ECharts option contains at least one renderable data point.
 * Prevents rendering a blank empty canvas when a workspace passes empty series or all-null/NaN values.
 */
export function hasRenderableEChartsData(option: EChartsCoreOption | null | undefined): boolean {
  if (!option || typeof option !== 'object') return false;
  const opt = option as AnyRecord;
  const seriesList = toArray(opt.series as AnyRecord | AnyRecord[] | undefined);
  if (seriesList.length === 0) {
    // Allow dataset-driven charts if dataset has rows
    const datasets = toArray(opt.dataset as AnyRecord | AnyRecord[] | undefined);
    return datasets.some((ds) => ds && Array.isArray(ds.source) && ds.source.length > 0);
  }

  for (const raw of seriesList) {
    if (!raw || typeof raw !== 'object') continue;
    const s = raw as AnyRecord;
    const data = s.data;
    if (Array.isArray(data) && data.length > 0) {
      const type = typeof s.type === 'string' ? s.type.toLowerCase() : '';
      if (STRUCTURAL_SERIES_TYPES.has(type)) return true;
      for (let i = 0; i < data.length; i++) {
        if (hasFiniteNumber(data[i])) return true;
      }
    }
    // Check dataset-bound series
    if (data === undefined) {
      const datasets = toArray(opt.dataset as AnyRecord | AnyRecord[] | undefined);
      if (datasets.some((ds) => ds && Array.isArray(ds.source) && ds.source.length > 0)) {
        return true;
      }
    }
    // Check markLine/markArea-only overlay series? Don't count them as primary data.
  }

  return false;
}

/**
 * Safely enforces terminal-wide ECharts tooltip hygiene without mutating caller options:
 * - Always confines floating tooltips inside the chart container (`confine: true`)
 *   so tooltips never clip past card boundaries, drawers, or viewport edges.
 * - Normalizes single-value object tooltip configs safely while leaving disabled tooltips untouched.
 */
export function polishEChartsOption(option: EChartsCoreOption): EChartsCoreOption {
  if (!option || typeof option !== 'object') return option;
  const opt = option as AnyRecord;
  const tooltip = opt.tooltip;

  if (tooltip && typeof tooltip === 'object' && !Array.isArray(tooltip)) {
    const tRec = tooltip as AnyRecord;
    if (tRec.show === false || tRec.confine === true) {
      return option;
    }
    return {
      ...opt,
      tooltip: {
        ...tRec,
        confine: true,
      },
    };
  }

  return option;
}
