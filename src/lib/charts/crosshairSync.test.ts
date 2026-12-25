import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractAxisTemporalData,
  findNearestTemporalIndex,
  formatCrosshairReadout,
  hasTimeComponent,
  parseTemporalMs,
} from './crosshairSync';

test('parseTemporalMs handles ISO dates, timestamps, epoch numbers, BusinessDay, and rejects non-dates', () => {
  const isoDate = parseTemporalMs('2026-12-23');
  assert.equal(isoDate, Date.UTC(2026, 11, 23));

  const spaceDt = parseTemporalMs('2026-12-23 14:30');
  assert.equal(spaceDt, Date.UTC(2026, 11, 23, 14, 30));

  const epochSec = parseTemporalMs(Math.floor(Date.UTC(2026, 11, 23, 15, 0) / 1000));
  assert.equal(epochSec, Date.UTC(2026, 11, 23, 15, 0));

  const bd = parseTemporalMs({ year: 2026, month: 12, day: 23 });
  assert.equal(bd, Date.UTC(2026, 11, 23));

  assert.equal(parseTemporalMs('1m'), null);
  assert.equal(parseTemporalMs('15d'), null);
  assert.equal(parseTemporalMs('95% ($330)'), null);
  assert.equal(parseTemporalMs(342.5), null);
  assert.equal(parseTemporalMs('Lag 3'), null);
});

test('hasTimeComponent distinguishes intraday timestamps from calendar dates', () => {
  assert.equal(hasTimeComponent('2026-12-23'), false);
  assert.equal(hasTimeComponent('2026-12-23T14:30:00Z'), true);
  assert.equal(hasTimeComponent('2026-12-23 14:30'), true);
  assert.equal(hasTimeComponent(Date.UTC(2026, 11, 23)), false);
  assert.equal(hasTimeComponent(Date.UTC(2026, 11, 23, 14, 30)), true);
});

test('extractAxisTemporalData detects multi-grid date axes and ignores non-temporal charts', () => {
  const decompOption = {
    xAxis: [
      { type: 'category', data: ['2026-01-02', '2026-01-05', '2026-01-06'] },
      { type: 'category', data: ['2026-01-02', '2026-01-05', '2026-01-06'] },
      { type: 'category', data: ['2026-01-02', '2026-01-05', '2026-01-06'] },
      { type: 'category', data: ['2026-01-02', '2026-01-05', '2026-01-06'] },
    ],
    yAxis: [{ type: 'value' }],
    series: [{ type: 'line', data: [1, 2, 3] }],
  };
  const extracted = extractAxisTemporalData(decompOption);
  assert.ok(extracted);
  assert.deepEqual(extracted.xAxisIndices, [0, 1, 2, 3]);
  assert.equal(extracted.axisMs.length, 3);
  assert.equal(extracted.hasTime, false);

  const acfOption = {
    xAxis: { type: 'category', data: ['1', '2', '3', '4', '5'] },
    yAxis: { type: 'value' },
    series: [{ type: 'bar', data: [0.1, -0.05, 0.02, 0.01, 0.0] }],
  };
  assert.equal(extractAxisTemporalData(acfOption), null);

  // Explicit time values override human labels like "1d", "15d" on OPT term structure
  const termOption = {
    xAxis: { type: 'category', data: ['1d', '15d', '36d'] },
    yAxis: { type: 'value' },
    series: [{ type: 'line', data: [0.22, 0.2, 0.19] }],
  };
  const termExtracted = extractAxisTemporalData(termOption, ['2026-12-24', '2027-01-08', '2027-01-29']);
  assert.ok(termExtracted);
  assert.deepEqual(termExtracted.xAxisIndices, [0]);
  assert.equal(termExtracted.axisMs[1], Date.UTC(2027, 0, 8));
});

test('findNearestTemporalIndex aligns offset date arrays and rejects out-of-range dates', () => {
  // Simulates STAT retDates (starts one bar later) vs full dates array
  const fullDates = [
    Date.UTC(2026, 0, 2),
    Date.UTC(2026, 0, 5),
    Date.UTC(2026, 0, 6),
    Date.UTC(2026, 0, 7),
  ];
  const retDates = fullDates.slice(1); // offset by 1 index!

  const target = retDates[1]; // 2026-01-06
  assert.equal(findNearestTemporalIndex(target, fullDates), 2);
  assert.equal(findNearestTemporalIndex(Date.UTC(2026, 0, 4), fullDates), 1); // weekend snaps to Mon
  assert.equal(findNearestTemporalIndex(Date.UTC(2028, 0, 1), fullDates), -1); // far outside tolerance
});

test('formatCrosshairReadout formats date-only and intraday UTC labels cleanly', () => {
  assert.equal(formatCrosshairReadout(Date.UTC(2026, 11, 23), false), '2026-12-23');
  assert.equal(formatCrosshairReadout(Date.UTC(2026, 11, 23, 14, 30), true), '2026-12-23 14:30');
});
