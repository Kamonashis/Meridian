import { describe, expect, it } from 'vitest';
import type { Time } from 'lightweight-charts';
import {
  buildRegimeBands,
  canIncrementalUpdate,
  computeLatestAnchoredLogicalRange,
  detectIntraday,
  formatLightweightTime,
  hasRenderablePoints,
  normalizeUniqueTimes,
  parseBarTime,
  timeSortKey,
  timeToKey,
  toLinePoints,
} from './lightweightAdapter';

describe('lightweightAdapter', () => {
  describe('parseBarTime', () => {
    it('keeps YYYY-MM-DD strings intact for daily/weekly/monthly bars', () => {
      expect(parseBarTime('2026-12-17')).toBe('2026-12-17');
      expect(parseBarTime(' 2026-01-05 ')).toBe('2026-01-05');
    });

    it('converts intraday ISO and space-separated timestamps to UTC epoch seconds', () => {
      const iso = parseBarTime('2026-12-17T14:30:00Z');
      const space = parseBarTime('2026-12-17 14:30:00');
      expect(typeof iso).toBe('number');
      expect(iso).toBe(Math.floor(Date.parse('2026-12-17T14:30:00Z') / 1000));
      expect(space).toBe(iso);
    });

    it('returns null for empty or invalid strings', () => {
      expect(parseBarTime('')).toBeNull();
      expect(parseBarTime('   ')).toBeNull();
      expect(parseBarTime('not-a-date')).toBeNull();
    });
  });

  describe('normalizeUniqueTimes & sort helpers', () => {
    it('sorts ascending and deduplicates colliding timestamps with last value winning', () => {
      const out = normalizeUniqueTimes([
        { time: '2026-01-03' as Time, value: 3 },
        { time: '2026-01-01' as Time, value: 1 },
        { time: '2026-01-02' as Time, value: 2 },
        { time: '2026-01-02' as Time, value: 22 },
      ]);
      expect(out).toEqual([
        { time: '2026-01-01', value: 1 },
        { time: '2026-01-02', value: 22 },
        { time: '2026-01-03', value: 3 },
      ]);
    });

    it('computes consistent keys and sort keys for BusinessDay, string, and UTCTimestamp', () => {
      const dStr = '2026-01-10' as Time;
      const bDay = { year: 2026, month: 1, day: 10 } as Time;
      const ts = Math.floor(Date.UTC(2026, 0, 10) / 1000) as Time;
      expect(timeSortKey(dStr)).toBe(timeSortKey(bDay));
      expect(timeSortKey(dStr)).toBe(timeSortKey(ts));
      expect(timeToKey(dStr)).toBe('d:2026-01-10');
      expect(timeToKey(bDay)).toBe('b:2026-01-10');
      expect(timeToKey(ts)).toBe(`u:${ts}`);
    });
  });

  describe('detectIntraday & formatLightweightTime', () => {
    it('detects intraday epoch timestamps', () => {
      expect(detectIntraday(['2026-01-01', '2026-01-02'] as Time[])).toBe(false);
      expect(detectIntraday([1760000000, 1760000300] as Time[])).toBe(true);
    });

    it('formats daily and intraday times cleanly', () => {
      expect(formatLightweightTime('2026-12-17' as Time)).toBe('2026-12-17');
      const ts = Math.floor(Date.parse('2026-12-17T14:35:00Z') / 1000) as Time;
      expect(formatLightweightTime(ts, true)).toBe('2026-12-17 14:35');
      expect(formatLightweightTime(ts, false)).toBe('2026-12-17');
      expect(formatLightweightTime({ year: 2026, month: 3, day: 5 } as Time)).toBe('2026-03-05');
    });
  });

  describe('buildRegimeBands', () => {
    it('collapses contiguous regime states into minimal bands and skips null colors', () => {
      const times = ['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04', '2026-01-05'] as Time[];
      const regimes: (number | null)[] = [0, 0, null, 2, 2];
      const bands = buildRegimeBands(times, regimes, (st) =>
        st === 0 ? 'rgba(0,255,0,0.1)' : st === 2 ? 'rgba(255,0,0,0.1)' : null,
      );
      expect(bands).toEqual([
        { from: '2026-01-01', to: '2026-01-03', color: 'rgba(0,255,0,0.1)' },
        { from: '2026-01-04', to: '2026-01-05', color: 'rgba(255,0,0,0.1)' },
      ]);
    });

    it('returns empty array on empty input', () => {
      expect(buildRegimeBands([], [], () => '#000')).toEqual([]);
    });
  });

  describe('canIncrementalUpdate', () => {
    it('allows O(1) update when tail bar refreshes or exactly one bar appends', () => {
      const t1 = '2026-01-01' as Time;
      const t2 = '2026-01-02' as Time;
      const t3 = '2026-01-03' as Time;
      expect(canIncrementalUpdate(2, timeToKey(t1), timeToKey(t2), [t1, t2])).toBe(true);
      expect(canIncrementalUpdate(2, timeToKey(t1), timeToKey(t2), [t1, t2, t3])).toBe(true);
    });

    it('falls back to full setData when length shrinks, jumps by >1, or leading anchor shifts', () => {
      const t1 = '2026-01-01' as Time;
      const t2 = '2026-01-02' as Time;
      const t3 = '2026-01-03' as Time;
      const t4 = '2026-01-04' as Time;
      expect(canIncrementalUpdate(2, timeToKey(t1), timeToKey(t2), [t1])).toBe(false);
      expect(canIncrementalUpdate(2, timeToKey(t1), timeToKey(t2), [t1, t2, t3, t4])).toBe(false);
      expect(canIncrementalUpdate(2, timeToKey(t1), timeToKey(t2), [t2, t3])).toBe(false);
      expect(canIncrementalUpdate(0, null, null, [t1])).toBe(false);
    });
  });

  describe('toLinePoints', () => {
    it('preserves whitespace gaps by default and drops non-finite entries when requested', () => {
      const times = ['2026-01-01', '2026-01-02', '2026-01-03'] as Time[];
      expect(toLinePoints(times, [10, null, 30])).toEqual([
        { time: '2026-01-01', value: 10 },
        { time: '2026-01-02' },
        { time: '2026-01-03', value: 30 },
      ]);
      expect(toLinePoints(times, [10, Number.NaN, 30], false)).toEqual([
        { time: '2026-01-01', value: 10 },
        { time: '2026-01-03', value: 30 },
      ]);
    });
  });

  describe('computeLatestAnchoredLogicalRange', () => {
    it('keeps the latest data point at the exact same horizontal fraction when zooming in and out', () => {
      const dataLength = 250;
      const lastIndex = dataLength - 1;
      const initial = { from: -0.5, to: 252.5 }; // includes 3-bar rightOffset
      const initialFrac = (lastIndex - initial.from) / (initial.to - initial.from);

      const zoomedIn = computeLatestAnchoredLogicalRange(initial, dataLength, 0.75);
      const inFrac = (lastIndex - zoomedIn.from) / (zoomedIn.to - zoomedIn.from);
      expect(inFrac).toBeCloseTo(initialFrac, 10);
      expect(zoomedIn.from).toBeGreaterThan(initial.from);
      expect(zoomedIn.to - zoomedIn.from).toBeCloseTo((initial.to - initial.from) * 0.75, 6);

      const zoomedOut = computeLatestAnchoredLogicalRange(zoomedIn, dataLength, 1 / 0.75);
      const outFrac = (lastIndex - zoomedOut.from) / (zoomedOut.to - zoomedOut.from);
      expect(outFrac).toBeCloseTo(initialFrac, 10);
      expect(zoomedOut.from).toBeCloseTo(initial.from, 6);
      expect(zoomedOut.to).toBeCloseTo(initial.to, 6);
    });

    it('clamps minimum span while keeping the latest bar fixed', () => {
      const next = computeLatestAnchoredLogicalRange({ from: 90, to: 100 }, 100, 0.1, 8);
      expect(next.to - next.from).toBeCloseTo(8, 6);
      const initialFrac = (99 - 90) / 10;
      const nextFrac = (99 - next.from) / (next.to - next.from);
      expect(nextFrac).toBeCloseTo(initialFrac, 10);
    });

    it('anchors to visible right edge when latest bar is panned off-screen', () => {
      const panned = { from: 0, to: 50 };
      const zoomed = computeLatestAnchoredLogicalRange(panned, 250, 0.5);
      expect(zoomed.to).toBeCloseTo(50, 10);
      expect(zoomed.from).toBeCloseTo(25, 10);
    });

    it('returns original range on empty data or invalid inputs', () => {
      const r = { from: 0, to: 10 };
      expect(computeLatestAnchoredLogicalRange(r, 0, 0.5)).toEqual(r);
      expect(computeLatestAnchoredLogicalRange(r, 10, -1)).toEqual(r);
      expect(computeLatestAnchoredLogicalRange({ from: 5, to: 5 }, 10, 0.5)).toEqual({ from: 5, to: 5 });
    });
  });

  describe('hasRenderablePoints', () => {
    it('returns false for empty or whitespace-only arrays and true for finite value/close points', () => {
      expect(hasRenderablePoints([])).toBe(false);
      expect(hasRenderablePoints([{ time: '2026-01-01' }, { time: '2026-01-02' }])).toBe(false);
      expect(hasRenderablePoints([{ time: '2026-01-01', value: Number.NaN }])).toBe(false);
      expect(hasRenderablePoints([{ time: '2026-01-01' }, { time: '2026-01-02', value: 1.23 }])).toBe(true);
      expect(hasRenderablePoints([{ time: '2026-01-01', close: 100 }])).toBe(true);
    });
  });
});
