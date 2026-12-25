import test from 'node:test';
import assert from 'node:assert/strict';
import type { LiveTick, MultiResponse } from './types';
import {
  MACRO_ASSET_CLASSES,
  applyLiveTickToReturnSeries,
  computeMacroCorrelationSnapshot,
  computeRollingCorrelationSeries,
} from './macro-correlation';

function makeTick(symbol: string, price: number, isoTime: string, changePct = 0.01): LiveTick {
  return {
    symbol,
    price,
    prevClose: price / (1 + changePct),
    change: price - price / (1 + changePct),
    changePct,
    volume: 1_000_000,
    dayHigh: price * 1.01,
    dayLow: price * 0.99,
    bid: price - 0.01,
    ask: price + 0.01,
    marketState: 'REGULAR',
    timestamp: Date.parse(isoTime),
    isoTime,
    receivedAt: Date.parse(isoTime),
  };
}

function buildSyntheticMulti(days = 80): MultiResponse {
  const dates: string[] = [];
  const start = Date.parse('2026-08-01T00:00:00Z');
  for (let i = 0; i < days; i++) {
    dates.push(new Date(start + i * 86_400_000).toISOString().slice(0, 10));
  }

  const mkSeries = (symbol: string, shortName: string, fn: (i: number) => number) => {
    const closes: number[] = [];
    const logReturns: (number | null)[] = [null];
    let p = 100;
    for (let i = 0; i < days; i++) {
      const r = i === 0 ? 0 : fn(i);
      p = p * Math.exp(r);
      closes.push(p);
      if (i > 0) logReturns.push(r);
    }
    return { symbol, shortName, currency: 'USD', closes, logReturns, lastPrice: closes[closes.length - 1] };
  };

  // Construct deterministic factor drivers so correlations have known signs:
  // SPY ~= +AAPL, TLT ~= -AAPL, DXY ~= -AAPL, GLD ~= orthogonal/mild+, CL=F ~= mild+
  const base = (i: number) => 0.012 * Math.sin(i * 0.7) + 0.006 * Math.cos(i * 1.3);
  const orth = (i: number) => 0.01 * Math.sin(i * 1.9 + 0.4);

  return {
    primary: 'AAPL',
    symbols: ['AAPL', 'TLT', 'GLD', 'DX-Y.NYB', 'CL=F', 'SPY'],
    alignedDates: dates,
    series: {
      AAPL: mkSeries('AAPL', 'Apple Inc.', (i) => base(i) + 0.002 * orth(i)),
      SPY: mkSeries('SPY', 'SPDR S&P 500', (i) => 0.9 * base(i) + 0.001 * orth(i)),
      TLT: mkSeries('TLT', '20+Y Treasury', (i) => -0.85 * base(i) + 0.003 * orth(i)),
      'DX-Y.NYB': mkSeries('DX-Y.NYB', 'US Dollar Index', (i) => -0.7 * base(i) - 0.004 * orth(i)),
      GLD: mkSeries('GLD', 'SPDR Gold Trust', (i) => 0.35 * orth(i) + 0.002 * base(i)),
      'CL=F': mkSeries('CL=F', 'WTI Crude', (i) => 0.4 * base(i) + 0.6 * orth(i)),
    },
    provenance: 'LIVE',
    fetchedAt: dates[dates.length - 1],
  };
}

test('MACRO_ASSET_CLASSES covers Treasuries, Gold, DXY, Crude, and Equities', () => {
  const labels = MACRO_ASSET_CLASSES.map((a) => a.label);
  assert.deepEqual(labels, ['Treasuries', 'Gold', 'DXY', 'Crude', 'Equities']);
});

test('applyLiveTickToReturnSeries patches same-day terminal bar and appends next-day bar accurately', () => {
  const dates = ['2026-10-01', '2026-10-02', '2026-10-03'];
  const closes = [100, 102, 101];
  const rets = [null, Math.log(102 / 100), Math.log(101 / 102)];

  const sameDay = applyLiveTickToReturnSeries(
    dates,
    closes,
    rets,
    makeTick('AAPL', 105, '2026-10-03T18:00:00Z', 0.0294),
    false,
  );
  assert.equal(sameDay.closes.length, 3);
  assert.equal(sameDay.closes[2], 105);
  assert.ok(Math.abs((sameDay.logReturns[2] ?? 0) - Math.log(105 / 102)) < 1e-12);
  assert.equal(sameDay.isLiveTick, true);

  const nextDay = applyLiveTickToReturnSeries(
    dates,
    closes,
    rets,
    makeTick('AAPL', 106, '2026-10-04T15:00:00Z', 0.0495),
    true,
  );
  assert.equal(nextDay.closes.length, 4);
  assert.equal(nextDay.closes[3], 106);
  assert.ok(Math.abs((nextDay.logReturns[3] ?? 0) - Math.log(106 / 101)) < 1e-12);
  assert.equal(nextDay.isLiveTick, true);
});

test('computeRollingCorrelationSeries produces exact ±1 bounds for co-moving and inverse series', () => {
  const n = 50;
  const a = Array.from({ length: n }, (_, i) => Math.sin(i * 0.5));
  const bPos = a.map((v) => v * 2.5);
  const bNeg = a.map((v) => -v * 1.2);

  const rPos = computeRollingCorrelationSeries(a, bPos, 30, 'pearson');
  const rNeg = computeRollingCorrelationSeries(a, bNeg, 30, 'pearson');
  assert.equal(rPos[28], null);
  assert.ok(Math.abs((rPos[29] ?? 0) - 1) < 1e-9);
  assert.ok(Math.abs((rNeg[n - 1] ?? 0) + 1) < 1e-9);
});

test('computeMacroCorrelationSnapshot computes symmetric 6x6 30D matrix, deltas, and live tick updates', () => {
  const multi = buildSyntheticMulti(80);
  const baseSnap = computeMacroCorrelationSnapshot(multi, 'AAPL', {}, { window: 30, method: 'pearson' });
  assert.ok(baseSnap);
  assert.equal(baseSnap.nodes.length, 6);
  assert.equal(baseSnap.primaryCards.length, 5);
  assert.equal(baseSnap.isLive, false);

  // Diagonal = 1, symmetric off-diagonals
  for (let i = 0; i < 6; i++) {
    assert.equal(baseSnap.matrix[i][i], 1);
    for (let j = i + 1; j < 6; j++) {
      assert.ok(Math.abs(baseSnap.matrix[i][j] - baseSnap.matrix[j][i]) < 1e-12);
    }
  }

  // Known signs from synthetic construction
  const spyCard = baseSnap.primaryCards.find((c) => c.symbol === 'SPY')!;
  const tltCard = baseSnap.primaryCards.find((c) => c.symbol === 'TLT')!;
  const dxyCard = baseSnap.primaryCards.find((c) => c.symbol === 'DX-Y.NYB')!;
  assert.ok(spyCard.corr > 0.9, `Expected SPY > 0.9, got ${spyCard.corr}`);
  assert.ok(tltCard.corr < -0.9, `Expected TLT < -0.9, got ${tltCard.corr}`);
  assert.ok(dxyCard.corr < -0.8, `Expected DXY < -0.8, got ${dxyCard.corr}`);
  assert.ok(spyCard.delta !== null);
  assert.ok(spyCard.sparkline.length > 0);

  // Apply a dramatic live shock tick on AAPL and TLT on a new trading day and verify matrix reacts live
  const lastAapl = multi.series.AAPL.closes.at(-1)!;
  const lastTlt = multi.series.TLT.closes.at(-1)!;
  const nextDateIso = '2026-10-20T16:00:00Z';
  const liveSnap = computeMacroCorrelationSnapshot(
    multi,
    'AAPL',
    {
      AAPL: makeTick('AAPL', lastAapl * 1.15, nextDateIso, 0.15),
      TLT: makeTick('TLT', lastTlt * 1.12, nextDateIso, 0.12),
    },
    { window: 30, method: 'pearson' },
  );
  assert.ok(liveSnap);
  assert.equal(liveSnap.isLive, true);
  assert.equal(liveSnap.liveTickCount, 2);
  assert.equal(liveSnap.dates.length, multi.alignedDates.length + 1);
  const shockedTlt = liveSnap.primaryCards.find((c) => c.symbol === 'TLT')!;
  assert.ok(shockedTlt.corr > tltCard.corr, 'Co-directed shock tick must shift rolling 30D correlation higher');
});

test('computeMacroCorrelationSnapshot deduplicates primary symbol when primary is a macro proxy', () => {
  const multi = buildSyntheticMulti(60);
  const spySnap = computeMacroCorrelationSnapshot(multi, 'SPY', {}, { window: 30, method: 'spearman' });
  assert.ok(spySnap);
  assert.equal(spySnap.nodes.length, 5);
  assert.equal(spySnap.nodes[0].symbol, 'SPY');
  assert.equal(spySnap.nodes[0].isPrimary, true);
  assert.equal(spySnap.strongestPos?.symbol !== 'SPY', true);
  assert.equal(spySnap.strongestNeg?.symbol !== 'SPY', true);
});
