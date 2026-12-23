import { describe, expect, it } from 'vitest';
import type { Time } from 'lightweight-charts';
import {
  buildRegimeBands,
  canIncrementalUpdate,
  detectIntraday,
  formatLightweightTime,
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
});
