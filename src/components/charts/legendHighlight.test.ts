import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildCapsuleVertices,
  buildRibbonVertices,
  computeFocusEase,
  DEFAULT_GLOW_COLOR,
  enhanceLegendHighlightOption,
  extractLegendSeriesGeometry,
  parseColorToRgb,
  resolveLegendEventSeriesName,
} from './legendHighlight';

describe('enhanceLegendHighlightOption', () => {
  it('adds stateAnimation and emphasis/blur to legend-eligible series while skipping heatmap and custom', () => {
    const opt = enhanceLegendHighlightOption({
      animation: false,
      series: [
        { name: 'Treasuries', type: 'line', data: [1, 2, 3] },
        { name: 'Volume', type: 'bar', data: [4, 5, 6] },
        { name: 'Spikes', type: 'scatter', data: [[0, 1]] },
        { name: 'Matrix', type: 'heatmap', data: [[0, 0, 1]] },
        { name: 'Custom', type: 'custom', renderItem: () => null, data: [1] },
      ],
    } as any);

    assert.equal(opt.animation, false);
    assert.deepEqual(opt.stateAnimation, { duration: 240, easing: 'cubicOut' });

    const series = opt.series as any[];
    assert.equal(series[0].emphasis.focus, 'series');
    assert.equal(series[0].emphasis.blurScope, 'coordinateSystem');
    assert.equal(series[0].blur.lineStyle.opacity, 0.16);
    assert.equal(series[0].blur.areaStyle.opacity, 0.06);

    assert.equal(series[1].emphasis.focus, 'series');
    assert.equal(series[1].blur.itemStyle.opacity, 0.18);

    assert.equal(series[2].emphasis.focus, 'series');
    assert.equal(series[2].blur.itemStyle.opacity, 0.16);

    assert.equal(series[3].emphasis, undefined);
    assert.equal(series[4].emphasis, undefined);
  });

  it('preserves explicit existing emphasis and blur overrides', () => {
    const opt = enhanceLegendHighlightOption({
      stateAnimation: { duration: 400 },
      series: [
        {
          name: 'CustomLine',
          type: 'line',
          emphasis: { focus: 'none', lineStyle: { width: 4 } },
          blur: { lineStyle: { opacity: 0.35 } },
          data: [1, 2],
        },
      ],
    } as any);

    assert.deepEqual(opt.stateAnimation, { duration: 400, easing: 'cubicOut' });
    const s0 = (opt.series as any[])[0];
    assert.equal(s0.emphasis.focus, 'none');
    assert.equal(s0.emphasis.lineStyle.width, 4);
    assert.equal(s0.blur.lineStyle.opacity, 0.35);
    assert.equal(s0.blur.itemStyle.opacity, 0.18);
  });
});

describe('resolveLegendEventSeriesName', () => {
  it('accepts legend-level highlight/downplay events without dataIndex', () => {
    assert.equal(
      resolveLegendEventSeriesName({ type: 'highlight', seriesName: 'Gold' }),
      'Gold',
    );
    assert.equal(
      resolveLegendEventSeriesName({ type: 'downplay', batch: [{ seriesName: 'Crude' }] }),
      'Crude',
    );
  });

  it('rejects data-point hover events that include dataIndex', () => {
    assert.equal(
      resolveLegendEventSeriesName({ type: 'highlight', seriesName: 'Gold', dataIndex: 5 }),
      null,
    );
    assert.equal(
      resolveLegendEventSeriesName({
        type: 'highlight',
        seriesName: 'Gold',
        dataIndexInside: 2,
      }),
      null,
    );
    assert.equal(
      resolveLegendEventSeriesName({
        type: 'highlight',
        batch: [{ seriesName: 'Gold', dataIndex: 0 }],
      }),
      null,
    );
    assert.equal(resolveLegendEventSeriesName({ type: 'highlight' }), null);
  });
});

describe('parseColorToRgb', () => {
  it('parses short hex, full hex, rgb, rgba, and gradient objects', () => {
    const [r1, g1, b1] = parseColorToRgb('#fff');
    assert.equal(r1, 1);
    assert.equal(g1, 1);
    assert.equal(b1, 1);

    const [r2, g2, b2] = parseColorToRgb('#00ff80');
    assert.ok(Math.abs(r2 - 0) < 1e-3);
    assert.ok(Math.abs(g2 - 1) < 1e-3);
    assert.ok(Math.abs(b2 - 128 / 255) < 1e-3);

    const [r3, g3, b3] = parseColorToRgb('rgba(255, 128, 0, 0.5)');
    assert.ok(Math.abs(r3 - 1) < 1e-3);
    assert.ok(Math.abs(g3 - 128 / 255) < 1e-3);
    assert.ok(Math.abs(b3 - 0) < 1e-3);

    const [r4, g4, b4] = parseColorToRgb({
      type: 'linear',
      colorStops: [{ offset: 0, color: '#ff0000' }],
    });
    assert.deepEqual([r4, g4, b4], [1, 0, 0]);

    assert.deepEqual(parseColorToRgb('not-a-color'), DEFAULT_GLOW_COLOR);
  });
});

describe('computeFocusEase', () => {
  it('smoothly approaches target and snaps within epsilon', () => {
    const mid = computeFocusEase(0, 1, 0.05, 0.22);
    assert.ok(mid > 0 && mid < 1);
    const closer = computeFocusEase(mid, 1, 0.05, 0.22);
    assert.ok(closer > mid && closer <= 1);
    const snapped = computeFocusEase(0.999, 1, 0.05, 0.22);
    assert.equal(snapped, 1);
    assert.equal(computeFocusEase(0.5, 1, 0, 0.22), 0.5);
  });
});

describe('buildRibbonVertices', () => {
  it('builds valid TRIANGLE_STRIP geometry with normalized normals and t progress', () => {
    const verts = buildRibbonVertices([
      [
        { x: 0, y: 10 },
        { x: 50, y: 10 },
        { x: 100, y: 10 },
      ],
    ]);
    // 3 points * 2 sides * 6 floats
    assert.equal(verts.length, 36);
    // First point side -1 and +1 have perpendicular normal (0, 1)
    assert.equal(verts[0], 0);
    assert.equal(verts[1], 10);
    assert.ok(Math.abs(verts[2] - 0) < 1e-4);
    assert.ok(Math.abs(verts[3] - 1) < 1e-4);
    assert.equal(verts[4], -1);
    assert.equal(verts[5], 0);
    assert.equal(verts[10], 1);
    // Middle point t == 0.5
    assert.ok(Math.abs(verts[17] - 0.5) < 1e-4);
    // End point t == 1
    assert.ok(Math.abs(verts[29] - 1) < 1e-4);
  });

  it('inserts degenerate break vertices between disconnected segments', () => {
    const verts = buildRibbonVertices([
      [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
      [
        { x: 30, y: 0 },
        { x: 40, y: 0 },
      ],
    ]);
    // 2 points * 2 + 2 degenerate + 2 points * 2 = 10 vertices * 6 floats
    assert.equal(verts.length, 60);
    assert.equal(verts[24 + 2], 0); // zero normal break vertex
    assert.equal(verts[24 + 3], 0);
    assert.equal(verts[30 + 0], 30);
    assert.equal(verts[30 + 2], 0);
  });
});

describe('buildCapsuleVertices', () => {
  it('emits 6 vertices (2 triangles) per line segment with arc-length t bounds', () => {
    const verts = buildCapsuleVertices([
      [
        { x: 0, y: 10 },
        { x: 50, y: 10 },
        { x: 100, y: 10 },
      ],
      [
        { x: 200, y: 20 },
        { x: 210, y: 20 },
      ],
    ]);
    // 2 segments in first polyline + 1 segment in second = 3 segments * 6 verts * 8 floats
    assert.equal(verts.length, 144);
    // First segment spans t0=0 to t1=0.5
    assert.equal(verts[0], 0);
    assert.equal(verts[1], 10);
    assert.equal(verts[2], 50);
    assert.equal(verts[3], 10);
    assert.ok(Math.abs(verts[6] - 0) < 1e-4);
    assert.ok(Math.abs(verts[7] - 0.5) < 1e-4);
    // Second segment spans t0=0.5 to t1=1.0
    const seg2 = 48;
    assert.ok(Math.abs(verts[seg2 + 6] - 0.5) < 1e-4);
    assert.ok(Math.abs(verts[seg2 + 7] - 1) < 1e-4);
    // Third segment (isolated across gap) restarts at t0=0, t1=1
    const seg3 = 96;
    assert.equal(verts[seg3 + 0], 200);
    assert.equal(verts[seg3 + 6], 0);
    assert.equal(verts[seg3 + 7], 1);
  });
});

describe('extractLegendSeriesGeometry', () => {
  it('samples line series segments across null gaps and resolves series color', () => {
    const mockInstance = {
      getOption: () => ({
        color: ['#38bdf8', '#f43f5e'],
        xAxis: [{ type: 'category' }],
        series: [
          {
            name: 'Equities',
            type: 'line',
            data: [10, 20, null, 30, 40],
          },
        ],
      }),
      convertToPixel: (_finder: unknown, coord: [number, number]) => [
        coord[0] * 25,
        100 - coord[1],
      ],
    } as any;

    const geom = extractLegendSeriesGeometry(mockInstance, 'Equities');
    assert.ok(geom);
    assert.equal(geom.kind, 'line');
    assert.equal(geom.segments.length, 2);
    assert.equal(geom.segments[0].length, 2);
    assert.equal(geom.segments[1].length, 2);
    assert.ok(Math.abs(geom.color[0] - 0x38 / 255) < 1e-3);
  });

  it('returns null for heatmap or unknown series names', () => {
    const mockInstance = {
      getOption: () => ({
        series: [{ name: 'Heat', type: 'heatmap', data: [[0, 0, 1]] }],
      }),
      convertToPixel: () => [0, 0],
    } as any;
    assert.equal(extractLegendSeriesGeometry(mockInstance, 'Heat'), null);
    assert.equal(extractLegendSeriesGeometry(mockInstance, 'Missing'), null);
  });
});
