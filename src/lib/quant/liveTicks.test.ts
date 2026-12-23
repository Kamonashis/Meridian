import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTickToHistory, buildWsUrl, computeTickFlash, formatUtcClock, resolveCandleBucket } from './liveTicks';
import type { HistoryResponse, Interval, LiveTick, OHLCVBar } from './types';

function makeSampleHistory(overrides: Partial<HistoryResponse['meta']> = {}, bars?: OHLCVBar[]): HistoryResponse {
  return {
    meta: {
      symbol: 'AAPL',
      currency: 'USD',
      exchangeName: 'NMS',
      instrumentType: 'EQUITY',
      shortName: 'Apple Inc.',
      longName: 'Apple Inc.',
      regularMarketPrice: 200,
      previousClose: 198,
      regularMarketDayHigh: 201,
      regularMarketDayLow: 197,
      regularMarketVolume: 1_000_000,
      fiftyTwoWeekHigh: 250,
      fiftyTwoWeekLow: 150,
      timezone: 'America/New_York',
      interval: '1d',
      range: '1y',
      ...overrides,
    },
    bars: bars ?? [
      { time: '2026-12-18', timestamp: 1, open: 195, high: 199, low: 194, close: 198, adjClose: 198, splitAdjClose: 198, totalReturnIndex: 100, volume: 900_000, dollarVolume: 178_200_000 },
      { time: '2026-12-21', timestamp: 2, open: 199, high: 201, low: 197, close: 200, adjClose: 200, splitAdjClose: 200, totalReturnIndex: 101.01, volume: 1_000_000, dollarVolume: 200_000_000 },
    ],
    dividends: [],
    splits: [],
    provenance: 'LIVE',
    fetchedAt: '2026-12-21T19:00:00.000Z',
  };
}

function makeIntradayHistory(interval: Interval, times: string[], timezone = 'America/New_York', baseVol = 1_000_000): HistoryResponse {
  const bars: OHLCVBar[] = times.map((t, i) => {
    const ts = Date.parse(`${t.replace(' ', 'T')}Z`);
    const px = 200 + i;
    return {
      time: t.slice(0, 16),
      timestamp: ts,
      open: px - 0.5,
      high: px + 0.5,
      low: px - 1,
      close: px,
      adjClose: px,
      splitAdjClose: px,
      totalReturnIndex: 100 + i * 0.5,
      volume: 10_000,
      dollarVolume: 10_000 * px,
    };
  });
  return makeSampleHistory(
    {
      interval,
      range: '1d',
      timezone,
      regularMarketPrice: bars[bars.length - 1].close,
      regularMarketVolume: baseVol,
    },
    bars,
  );
}

function makeTick(overrides: Partial<LiveTick> = {}): LiveTick {
  return {
    symbol: 'AAPL',
    price: 202.5,
    prevClose: 198,
    change: 4.5,
    changePct: 4.5 / 198,
    volume: 1_250_000,
    dayHigh: 202.5,
    dayLow: 197,
    bid: 202.4,
    ask: 202.6,
    marketState: 'REGULAR',
    timestamp: Date.parse('2026-12-21T19:45:12.000Z'),
    isoTime: '2026-12-21T19:45:12.000Z',
    receivedAt: Date.parse('2026-12-21T19:45:12.500Z'),
    ...overrides,
  };
}

test('liveTicks: applyTickToHistory updates last bar & meta idempotently without mutating prior bars', () => {
  const hist = makeSampleHistory();
  const tick = makeTick();
  const once = applyTickToHistory(hist, tick);
  assert.equal(once.bars.length, 2);
  assert.equal(once.meta.regularMarketPrice, 202.5);
  assert.equal(once.bars[1].splitAdjClose, 202.5);
  assert.equal(once.bars[1].high, 202.5);
  assert.equal(once.bars[1].volume, 1_250_000);
  assert.equal(once.bars[0].close, 198); // prior bar untouched
  assert.equal(hist.bars[1].close, 200); // original immutable

  // Applying the exact same tick a second time returns the exact same reference
  const twice = applyTickToHistory(once, tick);
  assert.equal(twice, once);
});

test('liveTicks: creates a new 1m candle when timeframe expires and fills subsequent ticks', () => {
  const hist = makeIntradayHistory('1m', ['2026-12-23 15:00:00', '2026-12-23 15:01:00'], 'America/New_York', 1_000_000);

  // Tick still inside 15:01 bucket updates bar in-place
  const t0 = makeTick({
    price: 201.4,
    volume: 1_000_400,
    timestamp: Date.parse('2026-12-23T15:01:45.000Z'),
  });
  const s0 = applyTickToHistory(hist, t0);
  assert.equal(s0.bars.length, 2);
  assert.equal(s0.bars[1].open, 200.5);
  assert.equal(s0.bars[1].close, 201.4);
  assert.equal(s0.bars[1].volume, 10_400);

  // First tick inside 15:02 creates a brand-new candle
  const t1 = makeTick({
    price: 202.0,
    volume: 1_000_900,
    timestamp: Date.parse('2026-12-23T15:02:02.000Z'),
  });
  const s1 = applyTickToHistory(s0, t1);
  assert.equal(s1.bars.length, 3);
  assert.equal(s1.bars[1].close, 201.4); // previous candle frozen
  assert.equal(s1.bars[2].time, '2026-12-23 15:02');
  assert.equal(s1.bars[2].open, 202.0);
  assert.equal(s1.bars[2].high, 202.0);
  assert.equal(s1.bars[2].low, 202.0);
  assert.equal(s1.bars[2].close, 202.0);
  assert.equal(s1.bars[2].volume, 500);
  assert.equal(s1.bars[2].totalReturnIndex, s1.bars[1].totalReturnIndex * (202.0 / s1.bars[1].adjClose));

  // Idempotent on re-delivery of the bar-opening tick
  assert.equal(applyTickToHistory(s1, t1), s1);

  // Subsequent ticks fill the new candle's H/L/C/V
  const t2 = makeTick({
    price: 203.2,
    volume: 1_001_600,
    timestamp: Date.parse('2026-12-23T15:02:18.000Z'),
  });
  const s2 = applyTickToHistory(s1, t2);
  assert.equal(s2.bars.length, 3);
  assert.equal(s2.bars[2].open, 202.0);
  assert.equal(s2.bars[2].high, 203.2);
  assert.equal(s2.bars[2].low, 202.0);
  assert.equal(s2.bars[2].close, 203.2);
  assert.equal(s2.bars[2].volume, 1_200);

  const t3 = makeTick({
    price: 201.1,
    volume: 1_001_900,
    timestamp: Date.parse('2026-12-23T15:02:49.000Z'),
  });
  const s3 = applyTickToHistory(s2, t3);
  assert.equal(s3.bars.length, 3);
  assert.equal(s3.bars[2].open, 202.0);
  assert.equal(s3.bars[2].high, 203.2);
  assert.equal(s3.bars[2].low, 201.1);
  assert.equal(s3.bars[2].close, 201.1);
  assert.equal(s3.bars[2].volume, 1_500);

  // Boundary crossing with the exact same price & volume STILL opens the new candle
  const t4 = makeTick({
    price: 201.1,
    volume: 1_001_900,
    timestamp: Date.parse('2026-12-23T15:03:00.000Z'),
  });
  const s4 = applyTickToHistory(s3, t4);
  assert.equal(s4.bars.length, 4);
  assert.equal(s4.bars[3].time, '2026-12-23 15:03');
  assert.equal(s4.bars[3].open, 201.1);
  assert.equal(s4.bars[3].volume, 0);
});

test('liveTicks: handles 5m, 15m, Yahoo partial trailing bar, and 1h phase offsets', () => {
  // Yahoo partial trailing bar at 15:01:42 does not duplicate 15:01
  const partialHist = makeIntradayHistory('1m', ['2026-12-23 15:00:00', '2026-12-23 15:01:42']);
  const samePartial = applyTickToHistory(
    partialHist,
    makeTick({ price: 202.1, timestamp: Date.parse('2026-12-23T15:01:55.000Z'), volume: 1_000_100 }),
  );
  assert.equal(samePartial.bars.length, 2);
  const rolledPartial = applyTickToHistory(
    samePartial,
    makeTick({ price: 202.3, timestamp: Date.parse('2026-12-23T15:02:01.000Z'), volume: 1_000_200 }),
  );
  assert.equal(rolledPartial.bars.length, 3);
  assert.equal(rolledPartial.bars[2].time, '2026-12-23 15:02');

  // 5m boundary rollover
  const hist5m = makeIntradayHistory('5m', ['2026-12-23 15:00:00', '2026-12-23 15:05:00']);
  assert.equal(
    applyTickToHistory(hist5m, makeTick({ timestamp: Date.parse('2026-12-23T15:09:59.000Z'), price: 201.5 })).bars.length,
    2,
  );
  const roll5m = applyTickToHistory(hist5m, makeTick({ timestamp: Date.parse('2026-12-23T15:10:00.000Z'), price: 201.6 }));
  assert.equal(roll5m.bars.length, 3);
  assert.equal(roll5m.bars[2].time, '2026-12-23 15:10');

  // 15m boundary rollover
  const hist15m = makeIntradayHistory('15m', ['2026-12-23 14:30:00', '2026-12-23 14:45:00']);
  const roll15m = applyTickToHistory(hist15m, makeTick({ timestamp: Date.parse('2026-12-23T15:00:05.000Z'), price: 203 }));
  assert.equal(roll15m.bars.length, 3);
  assert.equal(roll15m.bars[2].time, '2026-12-23 15:00');

  // 1h US equity (:30 phase)
  const hist1hEq = makeIntradayHistory('1h', ['2026-12-23 14:30:00', '2026-12-23 15:30:00'], 'America/New_York');
  assert.equal(
    applyTickToHistory(hist1hEq, makeTick({ timestamp: Date.parse('2026-12-23T16:29:59.000Z'), price: 202 })).bars.length,
    2,
  );
  const roll1hEq = applyTickToHistory(hist1hEq, makeTick({ timestamp: Date.parse('2026-12-23T16:30:02.000Z'), price: 202.5 }));
  assert.equal(roll1hEq.bars.length, 3);
  assert.equal(roll1hEq.bars[2].time, '2026-12-23 16:30');

  // 1h Crypto (:00 phase)
  const hist1hCrypto = makeIntradayHistory('1h', ['2026-12-23 14:00:00', '2026-12-23 15:00:00'], 'UTC');
  const roll1hCrypto = applyTickToHistory(
    hist1hCrypto,
    makeTick({ timestamp: Date.parse('2026-12-23T16:00:03.000Z'), price: 203.0 }),
  );
  assert.equal(roll1hCrypto.bars.length, 3);
  assert.equal(roll1hCrypto.bars[2].time, '2026-12-23 16:00');
});

test('liveTicks: rolls over calendar bars (1d, 1wk, 1mo) and resets day volume/high/low on new day', () => {
  // 1d rollover resets day volume/high/low instead of locking to previous day's cumulative values
  const hist1d = makeSampleHistory({ regularMarketVolume: 50_000_000, regularMarketDayHigh: 210, regularMarketDayLow: 195 });
  const nextDay = applyTickToHistory(
    hist1d,
    makeTick({
      price: 203,
      volume: 120_000,
      dayHigh: 203.5,
      dayLow: 202.5,
      timestamp: Date.parse('2026-12-22T14:31:00.000Z'),
    }),
  );
  assert.equal(nextDay.bars.length, 3);
  assert.equal(nextDay.bars[2].time, '2026-12-22');
  assert.equal(nextDay.bars[2].open, 203);
  assert.equal(nextDay.bars[2].high, 203.5);
  assert.equal(nextDay.bars[2].low, 202.5);
  assert.equal(nextDay.bars[2].volume, 120_000);
  assert.equal(nextDay.meta.regularMarketVolume, 120_000);
  assert.equal(nextDay.meta.regularMarketDayHigh, 203.5);
  assert.equal(nextDay.meta.regularMarketDayLow, 202.5);

  // 1wk rollover (Mon 2026-12-21 -> Mon 2026-12-28)
  const hist1wk = makeSampleHistory({ interval: '1wk' });
  const sameWeek = applyTickToHistory(hist1wk, makeTick({ timestamp: Date.parse('2026-12-24T16:00:00.000Z') }));
  assert.equal(sameWeek.bars.length, 2);
  const nextWeek = applyTickToHistory(hist1wk, makeTick({ timestamp: Date.parse('2026-12-28T15:00:00.000Z') }));
  assert.equal(nextWeek.bars.length, 3);
  assert.equal(nextWeek.bars[2].time, '2026-12-28');

  // 1mo rollover (Dec 2026 -> Jan 2027)
  const hist1mo = makeSampleHistory({ interval: '1mo' });
  const nextMonth = applyTickToHistory(hist1mo, makeTick({ timestamp: Date.parse('2027-01-04T15:00:00.000Z') }));
  assert.equal(nextMonth.bars.length, 3);
  assert.equal(nextMonth.bars[2].time, '2027-01-01');
});

test('liveTicks: guards against stale out-of-order ticks and closed-market phantom bars', () => {
  const hist = makeIntradayHistory('1m', ['2026-12-23 20:58:00', '2026-12-23 20:59:00']);

  // Stale tick from an older minute must not append or mutate the latest candle
  const stale = applyTickToHistory(
    hist,
    makeTick({ price: 999, timestamp: Date.parse('2026-12-23T20:57:30.000Z') }),
  );
  assert.equal(stale.bars.length, 2);
  assert.equal(stale.bars[1].close, 201);

  // Closed/post-market closing auction tick at 21:00 must not fabricate an after-hours candle
  const postClose = applyTickToHistory(
    hist,
    makeTick({ marketState: 'POST', price: 201.5, timestamp: Date.parse('2026-12-23T21:00:00.000Z') }),
  );
  assert.equal(postClose.bars.length, 2);

  // resolveCandleBucket sanity check for UTC daily boundary
  const bucket = resolveCandleBucket(Date.parse('2026-12-23T23:30:00.000Z'), '1d', 'America/New_York');
  assert.equal(bucket.time, '2026-12-23');
});

test('liveTicks: ignores mismatched symbol or invalid price', () => {
  const hist = makeSampleHistory();
  assert.equal(applyTickToHistory(hist, makeTick({ symbol: 'MSFT' })), hist);
  assert.equal(applyTickToHistory(hist, makeTick({ price: 0 })), hist);
  assert.equal(applyTickToHistory(hist, makeTick({ price: NaN })), hist);
});

test('liveTicks: flash direction, ws url protocol, and UTC clock formatter', () => {
  assert.equal(computeTickFlash(100, 100.5), 'up');
  assert.equal(computeTickFlash(100, 99.5), 'down');
  assert.equal(computeTickFlash(100, 100), 'flat');
  assert.equal(computeTickFlash(null, 100), 'flat');

  assert.equal(buildWsUrl('https:', 'example.com'), 'wss://example.com/ws/ticks');
  assert.equal(buildWsUrl('http:', 'localhost:3000'), 'ws://localhost:3000/ws/ticks');
  assert.equal(formatUtcClock(Date.parse('2026-12-21T19:45:12.000Z')), '19:45:12');
  assert.equal(formatUtcClock(null), '—');
});
