import { describe, expect, it } from 'vitest';
import type { EChartsCoreOption } from 'echarts';
import { hasRenderableEChartsData, polishEChartsOption } from './chartPolish';

describe('hasRenderableEChartsData', () => {
  it('returns false for empty or missing options and series', () => {
    expect(hasRenderableEChartsData(null)).toBe(false);
    expect(hasRenderableEChartsData(undefined)).toBe(false);
    expect(hasRenderableEChartsData({})).toBe(false);
    expect(hasRenderableEChartsData({ series: [] })).toBe(false);
    expect(hasRenderableEChartsData({ series: [{ type: 'line', data: [] }] })).toBe(false);
  });

  it('returns false when all series values are null, undefined, NaN, or blank', () => {
    expect(
      hasRenderableEChartsData({
        series: [
          { type: 'line', data: [null, undefined, Number.NaN, '', '—', '-'] },
          { type: 'scatter', data: [['2025-01-01', null], ['2025-01-02', Number.NaN]] },
          { type: 'bar', data: [{ value: null }, { value: Number.POSITIVE_INFINITY }] },
        ],
      }),
    ).toBe(false);
  });

  it('returns true for finite scalars, tuples, objects, structural types, and datasets', () => {
    expect(hasRenderableEChartsData({ series: [{ type: 'line', data: [null, 0] }] })).toBe(true);
    expect(hasRenderableEChartsData({ series: [{ type: 'line', data: ['1.25'] }] })).toBe(true);
    expect(hasRenderableEChartsData({ series: [{ type: 'scatter', data: [[1.2, 3.4]] }] })).toBe(true);
    expect(hasRenderableEChartsData({ series: [{ type: 'bar', data: [{ value: 42 }] }] })).toBe(true);
    expect(hasRenderableEChartsData({ series: [{ type: 'treemap', data: [{ name: 'A', children: [{ name: 'B' }] }] }] })).toBe(true);
    expect(hasRenderableEChartsData({ dataset: { source: [['x', 'y'], [1, 2]] }, series: [{ type: 'line' }] })).toBe(true);
    expect(hasRenderableEChartsData({ dataset: { source: [['x', 'y'], [1, 2]] } })).toBe(true);
  });

  it('does not treat markLine-only empty series as renderable data', () => {
    expect(
      hasRenderableEChartsData({
        series: [{ type: 'line', data: [], markLine: { data: [{ yAxis: 0 }] } }],
      }),
    ).toBe(false);
  });
});

describe('polishEChartsOption', () => {
  it('adds confine: true without mutating the caller option', () => {
    const input: EChartsCoreOption = {
      tooltip: { trigger: 'axis' },
      series: [{ type: 'line', data: [1, 2, 3] }],
    };
    const result = polishEChartsOption(input) as { tooltip?: { confine?: boolean; trigger?: string } };
    expect(result).not.toBe(input);
    expect(result.tooltip?.confine).toBe(true);
    expect(result.tooltip?.trigger).toBe('axis');
    expect((input.tooltip as { confine?: boolean }).confine).toBeUndefined();
  });

  it('returns the same reference when tooltip is already confined or disabled', () => {
    const alreadyConfined: EChartsCoreOption = { tooltip: { trigger: 'item', confine: true } };
    expect(polishEChartsOption(alreadyConfined)).toBe(alreadyConfined);

    const disabled: EChartsCoreOption = { tooltip: { show: false } };
    expect(polishEChartsOption(disabled)).toBe(disabled);

    const noTooltip: EChartsCoreOption = { series: [{ type: 'line', data: [1] }] };
    expect(polishEChartsOption(noTooltip)).toBe(noTooltip);
  });
});
