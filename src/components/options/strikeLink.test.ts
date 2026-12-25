import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createStrikeSyncBus,
  findNearestStrikeIndex,
  parseStrikeFromLabel,
} from './strikeLink';

test('createStrikeSyncBus broadcasts hover and leave events and deduplicates repeats', () => {
  const bus = createStrikeSyncBus();
  const seen: { sourceId: string; strike: number | null }[] = [];
  const unsub = bus.subscribe((evt) => seen.push(evt));

  bus.emitHover('gex-heatmap', 340);
  bus.emitHover('gex-heatmap', 340); // duplicate ignored
  bus.emitHover('gex-profile', 345);
  bus.emitLeave('gex-profile');
  bus.emitLeave('gex-profile'); // duplicate leave ignored

  unsub();
  bus.emitHover('opt-smile', 350); // after unsubscribe

  assert.deepEqual(seen, [
    { sourceId: 'gex-heatmap', strike: 340 },
    { sourceId: 'gex-profile', strike: 345 },
    { sourceId: 'gex-profile', strike: null },
  ]);
});

test('findNearestStrikeIndex matches closest strike within tolerance and rejects outliers', () => {
  const strikes = [320, 325, 330, 335, 340, 345, 350];

  assert.equal(findNearestStrikeIndex(strikes, 330), 2);
  assert.equal(findNearestStrikeIndex(strikes, 331.8), 2);
  assert.equal(findNearestStrikeIndex(strikes, 333.2), 3);
  assert.equal(findNearestStrikeIndex(strikes, 420), -1);
  assert.equal(findNearestStrikeIndex(strikes, null), -1);
  assert.equal(findNearestStrikeIndex([], 330), -1);
});

test('parseStrikeFromLabel parses moneyness and plain strike labels', () => {
  assert.equal(parseStrikeFromLabel('97% ($330)'), 330);
  assert.equal(parseStrikeFromLabel('102% ($347.5)'), 347.5);
  assert.equal(parseStrikeFromLabel('340.0'), 340);
  assert.equal(parseStrikeFromLabel(''), null);
});
