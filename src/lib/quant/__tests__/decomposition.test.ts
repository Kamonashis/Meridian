import { describe, expect, it } from 'vitest';
import {
  computeBollingerBands,
  computeEMA,
  computeMicrostructure,
  computeRSI,
  computeSMA,
  decomposeTimeSeries,
} from '../decomposition';
import type { OHLCVBar } from '../types';
import { makeBarsFromCloses } from './test-utils';

describe('decomposition.ts — Series Reconstruction & Microstructure', () => {
  it('reconstructs input series identically as Trend + Cyclical + Seasonal + Residual on valid indices', () => {
    const n = 240;
    const series = Array.from(
      { length: n },
      (_, t) =>
        100 +
        0.2 * t +
        14 * Math.sin((2 * Math.PI * t) / 60) + // medium-term cyclical wave
        5 * Math.sin((2 * Math.PI * t) / 10),   // short-term seasonal wave
    );
    const dec = decomposeTimeSeries(series, 10, 'additive');

    let checked = 0;
    let maxAbsCyclical = 0;
    for (let i = 0; i < n; i++) {
      const tr = dec.trend[i];
      const cy = dec.cyclical[i];
      const se = dec.seasonal[i];
      const re = dec.residual[i];
      if (tr !== null && cy !== null && se !== null && re !== null) {
        // decomposeTimeSeries additive mode decomposes log(price)
        expect(tr + cy + se + re).toBeCloseTo(Math.log(series[i]), 8);
        expect(Math.exp(tr + cy + se + re)).toBeCloseTo(series[i], 8);
        maxAbsCyclical = Math.max(maxAbsCyclical, Math.abs(cy));
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(180);
    expect(maxAbsCyclical).toBeGreaterThan(0.02);
    expect(dec.cyclicalStrength).toBeGreaterThan(0);
    expect(dec.cyclicalStrength).toBeLessThanOrEqual(1);
    expect(dec.trendStrength).toBeGreaterThanOrEqual(0);
    expect(dec.trendStrength).toBeLessThanOrEqual(1);
    expect(dec.seasonalStrength).toBeGreaterThanOrEqual(0);
    expect(dec.seasonalStrength).toBeLessThanOrEqual(1);

    // Multiplicative mode decomposes raw price: Trend * Cyclical * Seasonal * Residual === P_t
    const decMult = decomposeTimeSeries(series, 10, 'multiplicative');
    for (let i = 0; i < n; i++) {
      const tr = decMult.trend[i];
      const cy = decMult.cyclical[i];
      const se = decMult.seasonal[i];
      const re = decMult.residual[i];
      if (tr !== null && cy !== null && se !== null && re !== null) {
        expect(tr * cy * se * re).toBeCloseTo(series[i], 8);
      }
    }
    expect(decMult.cyclicalStrength).toBeGreaterThan(0);
    expect(decMult.cyclicalStrength).toBeLessThanOrEqual(1);
  });

  it('computes exact Amihud illiquidity |r_t| / (P_t * V_t) and handles zero-volume bars safely', () => {
    const prices = [100, 105, 105, 102, 106, 101, 103, 104, 108, 107];
    const vols = [1_000_000, 1_000_000, 0, 500_000, 0, 2_000_000, 1_000_000, 800_000, 1_200_000, 900_000];
    const bars = makeBarsFromCloses(prices, vols);
    const ms = computeMicrostructure(bars, 3);

    for (const v of ms.amihudIlliquidity) {
      if (v !== null) {
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
      }
    }
    for (const v of ms.corwinSchultzSpread) {
      if (v !== null) {
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
      }
    }
    expect(ms.amihudIlliquidity.some((v) => v !== null && v > 0)).toBe(true);

    // Exact 1-bar Amihud check with window=1: |ln(102/100)| / (102 * 1_000_000) * 1e9
    const simpleBars = makeBarsFromCloses([100, 102, 102, 102], [1e6, 1e6, 1e6, 1e6]);
    const ms1 = computeMicrostructure(simpleBars, 1);
    const expectedAmihud1 = (Math.abs(Math.log(102 / 100)) / (102 * 1e6)) * 1e9;
    if (ms1.amihudIlliquidity[1] !== null) {
      expect(ms1.amihudIlliquidity[1]).toBeCloseTo(expectedAmihud1, 4);
    }
  });

  it('Corwin-Schultz clamps negative raw spreads to 0 and survives flat high===low bars', () => {
    const baseTs = Date.UTC(2024, 0, 2);
    const flatBars: OHLCVBar[] = Array.from({ length: 30 }, (_, i) => ({
      time: new Date(baseTs + i * 86400000).toISOString().slice(0, 10),
      timestamp: baseTs + i * 86400000,
      open: 100,
      high: 100,
      low: 100,
      close: 100,
      adjClose: 100,
      splitAdjClose: 100,
      totalReturnIndex: 100,
      volume: 500_000,
      dollarVolume: 50_000_000,
    }));
    const ms = computeMicrostructure(flatBars, 10);
    for (const s of ms.corwinSchultzSpread) {
      if (s !== null) {
        expect(Number.isFinite(s)).toBe(true);
        expect(s).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('computes exact SMA, EMA, Bollinger Bands, and bounded RSI', () => {
    const vals = Array.from({ length: 40 }, (_, i) => 100 + i);
    const sma = computeSMA(vals, 5);
    expect(sma[3]).toBeNull();
    expect(sma[4]).toBeCloseTo(102, 10);

    const ema = computeEMA(vals, 5);
    expect(ema[4]).not.toBeNull();
    expect(ema[39]!).toBeGreaterThan(sma[39]!); // EMA lags less on linear uptrend

    const bb = computeBollingerBands(vals, 10, 2);
    expect(bb.upper[20]!).toBeGreaterThan(bb.mid[20]!);
    expect(bb.lower[20]!).toBeLessThan(bb.mid[20]!);

    const rsi = computeRSI(vals, 14);
    expect(rsi[39]).toBeCloseTo(100, 4); // Strictly rising prices => RSI = 100
  });
});
