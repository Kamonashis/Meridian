import type { EChartsCoreOption } from 'echarts';

interface SeriesLike {
  id?: string | number;
  name?: string;
  type?: string;
  stack?: string;
  xAxisIndex?: number;
  yAxisIndex?: number;
  coordinateSystem?: string;
  markLine?: unknown;
  markArea?: unknown;
  markPoint?: unknown;
}

interface AxisLike {
  type?: string;
  gridIndex?: number;
}

interface DataZoomLike {
  id?: string;
  type?: string;
}

interface VisualMapLike {
  id?: string;
  type?: string;
  orient?: string;
  seriesIndex?: number | number[];
}

function asArray<T>(val: unknown): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? (val as T[]) : [val as T];
}

function hasObject(val: unknown): boolean {
  return val !== undefined && val !== null;
}

/**
 * Computes a lightweight structural signature for an ECharts option.
 * Two options with identical signatures can be safely updated via
 * `setOption(next, { notMerge: false })` so ECharts preserves active
 * tooltips, crosshairs, emphasis, and hover state across live ticks.
 */
export function getChartTopologySignature(option: EChartsCoreOption | null | undefined): string {
  if (!option || typeof option !== 'object') return 'empty';
  const opt = option as Record<string, unknown>;

  const grids = asArray<Record<string, unknown>>(opt.grid).length;
  const xAxes = asArray<AxisLike>(opt.xAxis).map((a) => `${a?.type ?? 'category'}:${a?.gridIndex ?? 0}`);
  const yAxes = asArray<AxisLike>(opt.yAxis).map((a) => `${a?.type ?? 'value'}:${a?.gridIndex ?? 0}`);

  const specialCoords = ['polar', 'radar', 'geo', 'parallel', 'singleAxis', 'calendar', 'matrix']
    .filter((k) => hasObject(opt[k]));

  const legend = hasObject(opt.legend) ? `L${asArray(opt.legend).length}` : 'L0';
  const visualMaps = asArray<VisualMapLike>(opt.visualMap).map(
    (v) => `${v?.id ?? ''}:${v?.type ?? ''}:${v?.orient ?? ''}:${Array.isArray(v?.seriesIndex) ? v.seriesIndex.join('.') : (v?.seriesIndex ?? '')}`,
  );
  const dataZooms = asArray<DataZoomLike>(opt.dataZoom).map((d) => `${d?.id ?? ''}:${d?.type ?? ''}`);

  const tooltip = opt.tooltip as { show?: boolean; trigger?: string } | undefined;
  const tooltipSig = tooltip ? `${tooltip.show === false ? '0' : '1'}:${tooltip.trigger ?? 'item'}` : 'default';

  const series = asArray<SeriesLike>(opt.series).map((s, idx) => {
    const key = s?.id !== undefined ? `#${s.id}` : (s?.name ?? `@${idx}`);
    const flags = [
      hasObject(s?.markLine) ? 'ML' : '',
      hasObject(s?.markArea) ? 'MA' : '',
      hasObject(s?.markPoint) ? 'MP' : '',
    ].join('');
    return `${key}|${s?.type ?? ''}|${s?.stack ?? ''}|${s?.coordinateSystem ?? ''}|${s?.xAxisIndex ?? 0}:${s?.yAxisIndex ?? 0}|${flags}`;
  });

  if (series.length === 0) return 'no-series';

  return [
    `g:${grids}`,
    `x:${xAxes.join(',')}`,
    `y:${yAxes.join(',')}`,
    `sc:${specialCoords.join(',')}`,
    legend,
    `vm:${visualMaps.join(',')}`,
    `dz:${dataZooms.join(',')}`,
    `tt:${tooltipSig}`,
    `s:${series.join(';')}`,
  ].join('||');
}

/**
 * Determines whether ECharts `setOption` requires `notMerge: true`.
 * Returns `false` when structural topology matches so live WebSocket ticks
 * patch series data smoothly in place without dismissing active tooltips
 * or resetting crosshair state.
 */
export function shouldUseNotMerge(
  prevOption: EChartsCoreOption | null | undefined,
  nextOption: EChartsCoreOption | null | undefined,
): boolean {
  if (!prevOption || !nextOption) return true;
  const prevSig = getChartTopologySignature(prevOption);
  const nextSig = getChartTopologySignature(nextOption);
  if (prevSig === 'empty' || prevSig === 'no-series' || nextSig === 'empty' || nextSig === 'no-series') {
    return true;
  }
  return prevSig !== nextSig;
}
