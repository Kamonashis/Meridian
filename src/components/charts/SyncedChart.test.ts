import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ECHARTS_THEME_NAMES,
  MASTER_SYNC_GROUP,
  TERMINAL_ECHARTS_THEMES,
  resolveZoomBounds,
} from './SyncedChart';

test('SyncedChart exports master-sync constant and valid dual themes', () => {
  assert.equal(MASTER_SYNC_GROUP, 'master-sync');
  assert.equal(ECHARTS_THEME_NAMES.dark, 'meridian-dark');
  assert.equal(ECHARTS_THEME_NAMES.light, 'meridian-light');

  assert.equal(TERMINAL_ECHARTS_THEMES.dark.color[0], '#f59e0b');
  assert.equal(TERMINAL_ECHARTS_THEMES.light.color[0], '#b45309');
  assert.ok(TERMINAL_ECHARTS_THEMES.dark.tooltip.backgroundColor.includes('13, 17, 25'));
  assert.ok(TERMINAL_ECHARTS_THEMES.light.tooltip.backgroundColor.includes('255, 255, 255'));
});

test('resolveZoomBounds normalizes direct and batched dataZoom payloads', () => {
  assert.deepEqual(resolveZoomBounds({ start: 20, end: 80 }), [20, 80]);
  assert.deepEqual(resolveZoomBounds({ batch: [{ start: 10, end: 65 }] }), [10, 65]);
  assert.deepEqual(resolveZoomBounds({ start: -5, end: 120 }), [0, 100]);
  assert.deepEqual(resolveZoomBounds({ start: 70, end: 40 }), [70, 70]);
  assert.equal(resolveZoomBounds({}), null);
  assert.equal(resolveZoomBounds({ start: NaN, end: 50 }), null);
});
