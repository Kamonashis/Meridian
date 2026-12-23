import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_CANDLE_INTERVALS,
  DEFAULT_REGIME_COUNT,
  INTERVAL_DEFAULT_RANGE,
  clampRegimeCount,
  computeMarkovTransitionsDynamic,
  formatRegimeLabel,
  getRegimeColor,
  getRegimeColors,
  periodsPerYearForInterval,
} from './regimes';
import { classifyVolatilityRegimes } from './volatility';
import { computeRegimeSummaryForHistory } from './multiDurationRegimes';
import type { HistoryResponse, Interval, OHLCVBar } from './types';

function makeSyntheticHistory(interval: Interval, count = 180): HistoryResponse {
  const bars: OHLCVBar[] = [];
  let price = 100;
  for (let i = 0; i < count; i++) {
    // Alternate calm and volatile stretches so GMM cleanly separates regimes
    const vol = i % 60 < 15 ? 0.004 : i % 60 < 30 ? 0.01 : i % 60 < 45 ? 0.02 : 0.038;
    const shock = Math.sin(i * 1.7) * vol;
    const open = price;
    const close = Math.max(10, open * Math.exp(shock));
    const high = Math.max(open, close) * (1 + vol * 0.45);
    const low = Math.min(open, close) * (1 - vol * 0.45);
    bars.push({
      time: new Date(Date.UTC(2024, 0, 1) + i * 86_400_000).toISOString().slice(0, 10),
      timestamp: Date.UTC(2024, 0, 1) + i * 86_400_000,
      open,
      high,
      low,
      close,
      adjClose: close,
      splitAdjClose: close,
      totalReturnIndex: close,
      volume: 1_000_000,
      dollarVolume: 1_000_000 * close,
    });
    price = close;
  }
  return {
    meta: {
      symbol: 'TEST',
      currency: 'USD',
      exchangeName: 'NASDAQ',
      instrumentType: 'EQUITY',
      shortName: 'Test Corp',
      longName: 'Test Corporation',
      regularMarketPrice: price,
      previousClose: bars.at(-2)?.close ?? price,
      regularMarketDayHigh: price * 1.01,
      regularMarketDayLow: price * 0.99,
      regularMarketVolume: 1_000_000,
      fiftyTwoWeekHigh: 150,
      fiftyTwoWeekLow: 80,
      timezone: 'UTC',
      interval,
      range: INTERVAL_DEFAULT_RANGE[interval],
    },
    bars,
    dividends: [],
    splits: [],
    provenance: 'LIVE',
    fetchedAt: new Date().toISOString(),
  };
}

test('default regime count is 4 and clamping works across 2..8', () => {
  assert.equal(DEFAULT_REGIME_COUNT, 4);
  assert.equal(clampRegimeCount(1), 2);
  assert.equal(clampRegimeCount(4), 4);
  assert.equal(clampRegimeCount(12), 8);
  assert.equal(clampRegimeCount(NaN), 4);
});

test('every regime index has a unique color in both dark and light themes for K=2..8', () => {
  for (const theme of ['dark', 'light'] as const) {
    for (let k = 2; k <= 8; k++) {
      const colors = getRegimeColors(k, theme);
      assert.equal(colors.length, k);
      const unique = new Set(colors);
      assert.equal(unique.size, k, `Duplicate regime colors found for K=${k} (${theme})`);
      for (let s = 0; s < k; s++) {
        assert.equal(getRegimeColor(s, k, theme), colors[s]);
      }
    }
  }
});

test('numeric regime labels return pure numeric strings', () => {
  assert.equal(formatRegimeLabel('ALL'), 'ALL');
  assert.equal(formatRegimeLabel(null), '—');
  assert.equal(formatRegimeLabel(0), '0');
  assert.equal(formatRegimeLabel(1), '1');
  assert.equal(formatRegimeLabel(2), '2');
  assert.equal(formatRegimeLabel(3), '3');
  assert.equal(formatRegimeLabel(7), '7');
});

test('annualization factors are strictly descending from 1m to 1mo', () => {
  const factors = ALL_CANDLE_INTERVALS.map((iv) => periodsPerYearForInterval(iv));
  for (let i = 1; i < factors.length; i++) {
    assert.ok(factors[i] < factors[i - 1], `Expected ${ALL_CANDLE_INTERVALS[i]} < ${ALL_CANDLE_INTERVALS[i - 1]}`);
  }
  assert.equal(periodsPerYearForInterval('1d'), 252);
  assert.equal(periodsPerYearForInterval('1wk'), 52);
  assert.equal(periodsPerYearForInterval('1mo'), 12);
});

test('classifyVolatilityRegimes & Markov matrix work dynamically for K=2..6', () => {
  const volSeries: (number | null)[] = Array.from({ length: 240 }, (_, i) => {
    const phase = i % 80;
    if (phase < 20) return 0.08 + (i % 5) * 0.005;
    if (phase < 40) return 0.18 + (i % 5) * 0.008;
    if (phase < 60) return 0.34 + (i % 5) * 0.012;
    return 0.62 + (i % 5) * 0.02;
  });

  for (const k of [2, 3, 4, 5, 6]) {
    const res = classifyVolatilityRegimes(volSeries, k);
    assert.equal(res.numStates, k);
    assert.equal(res.means.length, k);
    assert.equal(res.counts.length, k);
    assert.equal(res.thresholds.length, k - 1);
    assert.equal(res.counts.reduce((a, b) => a + b, 0), volSeries.length);

    for (let s = 1; s < k; s++) {
      assert.ok(res.means[s] >= res.means[s - 1], `Expected sorted means for K=${k}`);
    }

    const markov = computeMarkovTransitionsDynamic(res.regimes, k);
    assert.equal(markov.numStates, k);
    assert.equal(markov.probs.length, k);
    for (let r = 0; r < k; r++) {
      assert.equal(markov.probs[r].length, k);
      const countSum = markov.counts[r].reduce((a, b) => a + b, 0);
      if (countSum > 0) {
        const probSum = markov.probs[r].reduce((a, b) => a + b, 0);
        assert.ok(Math.abs(probSum - 1) < 1e-9, `Row ${r} probs must sum to 1 for K=${k}`);
      }
    }
  }
});

test('multi-duration regime modeling runs cleanly across every unique candle interval', () => {
  for (const iv of ALL_CANDLE_INTERVALS) {
    const hist = makeSyntheticHistory(iv, 160);
    const summary = computeRegimeSummaryForHistory(iv, hist, 4, 'splitAdj');
    assert.equal(summary.interval, iv);
    assert.equal(summary.periodsPerYear, periodsPerYearForInterval(iv));
    assert.equal(summary.status, 'ok');
    assert.equal(summary.counts.length, 4);
    assert.equal(summary.occupancy.length, 4);
    assert.equal(summary.transitionProbs.length, 4);
    assert.ok(summary.currentRegime !== null && summary.currentRegime >= 0 && summary.currentRegime < 4);
    const occSum = summary.occupancy.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(occSum - 1) < 1e-9);
  }
});
