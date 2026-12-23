import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyZoomStepToState,
  buildZoomEnhancedOption,
  extractZoomStateFromOption,
  groupAxisIndicesByGrid,
  isCartesianOption,
  isZoomStateActive,
} from './chartZoom';

test('isCartesianOption distinguishes cartesian from non-cartesian options', () => {
  assert.equal(isCartesianOption({ xAxis: { type: 'category' }, yAxis: { type: 'value' }, series: [{ type: 'line' }] }), true);
  assert.equal(isCartesianOption({ series: [{ type: 'pie', data: [] }] }), false);
  assert.equal(isCartesianOption({}), false);
});

test('groupAxisIndicesByGrid groups dual y-axes on same grid and separates multi-grid subplots', () => {
  assert.deepEqual(groupAxisIndicesByGrid([{ gridIndex: 0 }, { gridIndex: 0 }]), [[0, 1]]);
  assert.deepEqual(
    groupAxisIndicesByGrid([{ gridIndex: 0 }, { gridIndex: 1 }, { gridIndex: 2 }, { gridIndex: 3 }]),
    [[0], [1], [2], [3]],
  );
});

test('buildZoomEnhancedOption adds horizontal and vertical inside zoom with unique Y ids', () => {
  const base = {
    xAxis: { type: 'category', data: ['a', 'b', 'c'] },
    yAxis: { type: 'value' },
    series: [{ type: 'line', data: [1, 2, 3] }],
  };

  const res = buildZoomEnhancedOption(base, {
    chartId: 'stat-hist-chart',
    zoomMode: 'xy',
    savedZoom: {},
    theme: 'dark',
    showSliders: false,
  });

  assert.equal(res.isCartesian, true);
  const dz = (res.option as { dataZoom: Record<string, unknown>[] }).dataZoom;
  assert.equal(dz.length, 2);
  assert.equal(dz[0].type, 'inside');
  assert.equal(dz[0].zoomOnMouseWheel, true);
  assert.equal(dz[1].type, 'inside');
  assert.equal(dz[1].orient, 'vertical');
  assert.equal(dz[1].filterMode, 'none');
  assert.ok(String(dz[1].id).includes('stat-hist-chart'));
});

test('buildZoomEnhancedOption preserves zoomed X and Y bounds when incoming option resets to 0..100', () => {
  const incomingTickOption = {
    xAxis: { type: 'category', data: ['t1', 't2', 't3', 't4'] },
    yAxis: { type: 'value' },
    dataZoom: [{ type: 'inside', start: 0, end: 100 }],
    series: [{ type: 'line', data: [10, 11, 12, 13.5] }],
  };

  const savedZoom = {
    'x:0': { start: 25, end: 75 },
    'y:0': { start: 18, end: 82 },
  };

  const res = buildZoomEnhancedOption(incomingTickOption, {
    chartId: 'tape-main',
    zoomMode: 'xy',
    savedZoom,
    theme: 'dark',
    showSliders: true,
  });

  const dz = (res.option as { dataZoom: Record<string, unknown>[] }).dataZoom;
  const xInside = dz.find((d) => d.type === 'inside' && d.yAxisIndex === undefined)!;
  const yInside = dz.find((d) => d.type === 'inside' && d.yAxisIndex !== undefined)!;
  const xSlider = dz.find((d) => d.type === 'slider' && d.yAxisIndex === undefined)!;
  const ySlider = dz.find((d) => d.type === 'slider' && d.yAxisIndex !== undefined)!;

  assert.equal(xInside.start, 25);
  assert.equal(xInside.end, 75);
  assert.equal(yInside.start, 18);
  assert.equal(yInside.end, 82);
  assert.equal(xSlider.start, 25);
  assert.equal(xSlider.end, 75);
  assert.equal(ySlider.start, 18);
  assert.equal(ySlider.end, 82);
});

test('buildZoomEnhancedOption honors zoomMode X / Y / XY locks', () => {
  const base = {
    xAxis: { type: 'category', data: ['a', 'b'] },
    yAxis: { type: 'value' },
    series: [{ type: 'line', data: [1, 2] }],
  };

  const xOnly = buildZoomEnhancedOption(base, {
    chartId: 'c1',
    zoomMode: 'x',
    savedZoom: {},
    theme: 'light',
    showSliders: false,
  });
  const dzX = (xOnly.option as { dataZoom: Record<string, unknown>[] }).dataZoom;
  assert.equal(dzX[0].zoomOnMouseWheel, true);
  assert.equal(dzX[1].zoomOnMouseWheel, false);

  const yOnly = buildZoomEnhancedOption(base, {
    chartId: 'c1',
    zoomMode: 'y',
    savedZoom: {},
    theme: 'light',
    showSliders: false,
  });
  const dzY = (yOnly.option as { dataZoom: Record<string, unknown>[] }).dataZoom;
  assert.equal(dzY[0].zoomOnMouseWheel, false);
  assert.equal(dzY[1].zoomOnMouseWheel, true);
});

test('applyZoomStepToState zooms smoothly and extractZoomStateFromOption round-trips', () => {
  let state = applyZoomStepToState({}, 1, 2, 'xy', 'in');
  assert.equal(isZoomStateActive(state), true);
  assert.ok(state['x:0'].start! > 10 && state['x:0'].end! < 90);
  assert.ok(state['y:0'].start! > 10 && state['y:0'].end! < 90);
  assert.ok(state['y:1'].start! > 10 && state['y:1'].end! < 90);

  const extracted = extractZoomStateFromOption([
    { id: 'mq_x_in_abc_g0', start: 20, end: 80 },
    { id: 'mq_y_in_abc_g0', start: 15, end: 85 },
    { id: 'mq_y_in_abc_g1', start: 30, end: 70 },
  ]);
  assert.deepEqual(extracted, {
    'x:0': { start: 20, end: 80 },
    'y:0': { start: 15, end: 85 },
    'y:1': { start: 30, end: 70 },
  });

  state = applyZoomStepToState(state, 1, 2, 'xy', 'out');
  assert.equal(state['x:0'].start, 0);
  assert.equal(state['x:0'].end, 100);
});
