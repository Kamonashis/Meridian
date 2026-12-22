import { describe, expect, it } from 'vitest';
import {
  adfTest,
  computeCorrelogram,
  computeLogReturns,
  computeMoments,
  computeNormalQQ,
  computeRollingBetaAlpha,
  solveOLS,
} from '../stats';
import { computeMicrostructure, decomposeTimeSeries } from '../decomposition';
import {
  classifyVolatilityRegimes,
  closeToCloseVol,
  computeDrawdowns,
  computeEWMA,
  fitGarch11,
  fitHarRV,
  garmanKlassVol,
  parkinsonVol,
  yangZhangVol,
} from '../volatility';
import { computeEVTVaRES, computeHillEstimator, computeMeanExcessPlot, computeVaRComparison, fitGPD } from '../evt';
import { blackScholesGreeks, computeBreedenLitzenbergerRND, computeGEXAndSkew, solveImpliedVolatility } from '../options';
import { runVaRBacktest, kpssTest, computeOmegaCurve } from '../validation';
import { scoreCrossSectionalPeers } from '../factors';
import { evaluatePortfolioShock, repairPSDCorrelation } from '../stress';
import { makeBarsFromCloses } from './test-utils';

describe('edge-cases.test.ts — Degenerate, Contaminated, Expired & Extreme Inputs', () => {
  it('survives empty, single-element, short (N=5), and flat constant series with zero throws or leaked NaN', () => {
    const cases: number[][] = [
      [],
      [100],
      [100, 100, 100, 100, 100],
      [100, 101, 102, 101, 100],
      [100, NaN, Infinity, -Infinity, -5, 0, 100, 102],
    ];

    for (const c of cases) {
      expect(() => computeLogReturns(c)).not.toThrow();
      const rets = computeLogReturns(c);
      // computeLogReturns preserves index alignment with NaN for invalid price pairs, never Infinity
      expect(rets.every((x) => !Number.isFinite(x) ? Number.isNaN(x) : true)).toBe(true);

      const m = computeMoments(c);
      expect(Number.isFinite(m.mean)).toBe(true);
      expect(Number.isFinite(m.stdDev)).toBe(true);
      expect(Number.isFinite(m.jbPValue)).toBe(true);

      expect(() => adfTest(c)).not.toThrow();
      expect(() => kpssTest(c)).not.toThrow();
      expect(() => computeCorrelogram(c, 20)).not.toThrow();
      expect(() => computeNormalQQ(c)).not.toThrow();
      expect(() => computeRollingBetaAlpha(c, c, 20)).not.toThrow();
      expect(() => computeOmegaCurve(c)).not.toThrow();
      expect(() => fitGarch11(c)).not.toThrow();
      expect(() => computeEWMA(c)).not.toThrow();
      expect(() => computeVaRComparison(c, 0.99)).not.toThrow();
      expect(() => fitGPD(c, 0.95)).not.toThrow();
      expect(() => computeHillEstimator(c, 20)).not.toThrow();
      expect(() => computeMeanExcessPlot(c, 10)).not.toThrow();
      expect(() => decomposeTimeSeries(c, 5, 'additive')).not.toThrow();
      expect(() => runVaRBacktest(c, 0.99, 60)).not.toThrow();

      const bars = makeBarsFromCloses(c.filter((x) => Number.isFinite(x) && x > 0));
      expect(() => closeToCloseVol(c, 21)).not.toThrow();
      expect(() => parkinsonVol(bars, 21)).not.toThrow();
      expect(() => garmanKlassVol(bars, 21)).not.toThrow();
      expect(() => yangZhangVol(bars, 21)).not.toThrow();
      expect(() => fitHarRV(bars, 252)).not.toThrow();
      expect(() => computeDrawdowns(bars, bars.map((b) => b.close), 5)).not.toThrow();
      expect(() => computeMicrostructure(bars, 10)).not.toThrow();
      expect(() => classifyVolatilityRegimes(closeToCloseVol(c, 5))).not.toThrow();
    }
  });

  it('survives collinear OLS columns and single-point / empty peer lists without NaN', () => {
    const X = [
      [1, 2, 4],
      [1, 3, 6],
      [1, 4, 8],
      [1, 5, 10],
      [1, 6, 12],
    ];
    const y = [3, 5, 7, 9, 11];
    expect(() => solveOLS(X, y)).not.toThrow();
    const res = solveOLS(X, y);
    expect(res.every((b) => Number.isFinite(b))).toBe(true);

    expect(scoreCrossSectionalPeers([], { mom12_1: 1, resMom: 1, high52w: 1, bab: 1, ivol: 1, quality: 1, pead: 1, optSignal: 1 })).toEqual([]);
    expect(() => repairPSDCorrelation([[1]])).not.toThrow();
  });

  it('handles expired options (T=0, T=-0.01) and extreme strikes (0.01*S, 10*S) cleanly with finite outputs', () => {
    for (const T of [0, -0.01, 1e-6]) {
      for (const K of [1, 100, 1000]) {
        for (const type of ['call', 'put'] as const) {
          const g = blackScholesGreeks(type, 100, K, T, 0.04, 0.25, 0.01);
          expect(Number.isFinite(g.price)).toBe(true);
          expect(g.price).toBeGreaterThanOrEqual(0);
          expect(Number.isFinite(g.delta)).toBe(true);
          expect(Number.isFinite(g.gamma)).toBe(true);
          expect(Number.isFinite(g.vega)).toBe(true);
          if (T <= 0) {
            expect(solveImpliedVolatility(type, g.price, 100, K, T, 0.04, 0.01)).toBeNull();
          } else {
            const iv = solveImpliedVolatility(type, g.price, 100, K, T, 0.04, 0.01);
            expect(iv === null || Number.isFinite(iv)).toBe(true);
          }
        }
      }
    }

    // Expired option inside stress portfolio settles to exact intrinsic value with zero Greeks
    const expiredBook = [
      {
        id: 'exp1',
        kind: 'OPTION' as const,
        symbol: 'SPY',
        optionType: 'CALL' as const,
        side: 'LONG' as const,
        strike: 90,
        expiryDate: '2020-01-01',
        contracts: 1,
        multiplier: 100 as const,
        entryPrice: 5,
        currentPrice: 10,
        impliedVol: 0.25,
        dividendYield: 0,
      },
    ];
    const expReval = evaluatePortfolioShock(expiredBook, { SPY: 100 }, 0.04, {
      globalSpotShockPct: 0,
      parallelIvShiftVolPts: 10,
      skewTiltVolPts: 0,
      rateShiftBps: 0,
      horizonDays: 0,
      spotVolCoupling: false,
      spotVolKappa: 0,
    });
    expect(expReval.baseValue).toBeCloseTo(1000, 2);
    expect(expReval.positions[0].vegaContrib).toBe(0);

    // Empty options chains for RND / GEX
    expect(() => computeBreedenLitzenbergerRND([], [], 100, 0.5, 0.04, 0)).not.toThrow();
    expect(() => computeGEXAndSkew([], [], 100, 0.5, 0.04, 0)).not.toThrow();
    expect(() => computeEVTVaRES(fitGPD([], 0.95), 0.99)).not.toThrow();
  });
});
