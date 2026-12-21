import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTickToHistory, buildWsUrl, computeTickFlash, formatUtcClock } from './liveTicks';
import type { HistoryResponse, LiveTick } from './types';

function makeSampleHistory(): HistoryResponse {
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
    },
    bars: [
      { time: '2026-12-18', timestamp: 1, open: 195, high: 199, low: 194, close: 198, adjClose: 198, splitAdjClose: 198, totalReturnIndex: 100, volume: 900_000, dollarVolume: 178_200_000 },
      { time: '2026-12-21', timestamp: 2, open: 199, high: 201, low: 197, close: 200, adjClose: 200, splitAdjClose: 200, totalReturnIndex: 101.01, volume: 1_000_000, dollarVolume: 200_000_000 },
    ],
    dividends: [],
    splits: [],
    provenance: 'LIVE',
    fetchedAt: '2026-12-21T19:00:00.000Z',
  };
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
