import test from 'node:test';
import assert from 'node:assert/strict';
import { getChartTopologySignature, shouldUseNotMerge } from './chartPatch';

test('shouldUseNotMerge returns false when only series data and axis labels update on live ticks', () => {
  const prev = {
    grid: { left: 12, right: 48 },
    xAxis: { type: 'category', data: ['10:00', '10:01'] },
    yAxis: { type: 'value' },
    tooltip: { show: true, trigger: 'axis' },
    series: [
      { id: 'spot', name: 'Spot', type: 'line', data: [100, 101] },
      { id: 'vwap', name: 'VWAP', type: 'line', data: [99.8, 100.2] },
    ],
  };
  const next = {
    grid: { left: 12, right: 48 },
    xAxis: { type: 'category', data: ['10:00', '10:01', '10:02'] },
    yAxis: { type: 'value' },
    tooltip: { show: true, trigger: 'axis' },
    series: [
      { id: 'spot', name: 'Spot', type: 'line', data: [100, 101, 102.5] },
      { id: 'vwap', name: 'VWAP', type: 'line', data: [99.8, 100.2, 100.9] },
    ],
  };

  assert.equal(shouldUseNotMerge(prev, next), false);
});

test('shouldUseNotMerge returns true when series count, type, or stack changes', () => {
  const base = {
    xAxis: { type: 'category' },
    yAxis: { type: 'value' },
    series: [{ id: 'gex', type: 'bar', data: [1, -2] }],
  };
  const addedSeries = {
    xAxis: { type: 'category' },
    yAxis: { type: 'value' },
    series: [
      { id: 'gex', type: 'bar', data: [1, -2] },
      { id: 'cum', type: 'line', data: [1, -1] },
    ],
  };
  const changedType = {
    xAxis: { type: 'category' },
    yAxis: { type: 'value' },
    series: [{ id: 'gex', type: 'line', data: [1, -2] }],
  };

  assert.equal(shouldUseNotMerge(base, addedSeries), true);
  assert.equal(shouldUseNotMerge(base, changedType), true);
});

test('shouldUseNotMerge returns true when markLine or axis type toggles', () => {
  const withoutMark = {
    xAxis: { type: 'category' },
    yAxis: { type: 'value' },
    series: [{ name: 'Smile', type: 'line', data: [0.2, 0.25] }],
  };
  const withMark = {
    xAxis: { type: 'category' },
    yAxis: { type: 'value' },
    series: [{ name: 'Smile', type: 'line', data: [0.2, 0.25], markLine: { data: [{ xAxis: 1 }] } }],
  };
  const logAxis = {
    xAxis: { type: 'category' },
    yAxis: { type: 'log' },
    series: [{ name: 'Smile', type: 'line', data: [0.2, 0.25] }],
  };

  assert.equal(shouldUseNotMerge(withoutMark, withMark), true);
  assert.equal(shouldUseNotMerge(withoutMark, logAxis), true);
});

test('shouldUseNotMerge returns true for null, empty, or series-less options', () => {
  const valid = {
    xAxis: { type: 'category' },
    yAxis: { type: 'value' },
    series: [{ name: 'A', type: 'line', data: [1] }],
  };
  assert.equal(getChartTopologySignature(null), 'empty');
  assert.equal(getChartTopologySignature({}), 'no-series');
  assert.equal(shouldUseNotMerge(null, valid), true);
  assert.equal(shouldUseNotMerge({}, valid), true);
  assert.equal(shouldUseNotMerge(valid, {}), true);
});
