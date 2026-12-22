import { describe, expect, it } from 'vitest';
import {
  evalNelsonSiegelForward,
  evalNelsonSiegelSpot,
  fitNelsonSiegel,
  normalizeYahooYieldSeries,
  normalizeYahooYieldValue,
  solveMertonModel,
} from '../credit';
import { centralDiff } from './test-utils';

describe('credit, yield curve & Merton structural engine', () => {
  describe('Yahoo yield unit normalization', () => {
    it('normalizes 10x scaled, percent, and decimal yield series to decimal annual yield', () => {
      expect(normalizeYahooYieldSeries([42.5, 43.0, 41.8, null])).toEqual([0.0425, 0.043, 0.0418, null]);
      expect(normalizeYahooYieldSeries([4.25, 4.30, 4.18, null])).toEqual([0.0425, 0.043, 0.0418, null]);
      expect(normalizeYahooYieldSeries([0.0425, 0.043, 0.0418, null])).toEqual([0.0425, 0.043, 0.0418, null]);

      expect(normalizeYahooYieldValue(42.5)).toBeCloseTo(0.0425, 8);
      expect(normalizeYahooYieldValue(4.25)).toBeCloseTo(0.0425, 8);
      expect(normalizeYahooYieldValue(0.0425)).toBeCloseTo(0.0425, 8);
      expect(normalizeYahooYieldValue(null)).toBeNull();
    });
  });

  describe('Nelson-Siegel yield curve fitting & forward curve', () => {
    it('recovers synthetic curve parameters accurately and matches forward rate derivative identity', () => {
      const trueParams = { beta0: 0.045, beta1: -0.015, beta2: 0.02, lambda: 1.8 };
      const tenors = [0.25, 0.5, 1, 2, 5, 10, 20, 30];
      const yields = tenors.map((tau) => evalNelsonSiegelSpot(trueParams, tau));

      const fit = fitNelsonSiegel(tenors, yields);
      expect(fit).not.toBeNull();
      expect(fit!.rmseBps).toBeLessThan(1.0);
      expect(fit!.beta0).toBeCloseTo(trueParams.beta0, 4);
      expect(fit!.beta1).toBeCloseTo(trueParams.beta1, 4);
      expect(fit!.beta2).toBeCloseTo(trueParams.beta2, 4);
      expect(fit!.lambda).toBeCloseTo(trueParams.lambda, 2);

      // Limiting identities: y(0+) = beta0 + beta1, y(inf) = beta0
      expect(evalNelsonSiegelSpot(fit!, 0)).toBeCloseTo(fit!.beta0 + fit!.beta1, 8);
      expect(evalNelsonSiegelSpot(fit!, 10000)).toBeCloseTo(fit!.beta0, 3);

      // Instantaneous forward rate f(tau) = d/dtau [tau * y(tau)]
      for (const tau of [0.5, 2, 5, 10, 20]) {
        const numericFwd = centralDiff((t) => t * evalNelsonSiegelSpot(fit!, t), tau, 1e-4);
        const analyticFwd = evalNelsonSiegelForward(fit!, tau);
        expect(Math.abs(analyticFwd - numericFwd)).toBeLessThan(1e-5);
      }
    });
  });

  describe('Merton (1974) structural credit model', () => {
    it('converges coupled system (equity & vol residuals < 1e-5)', () => {
      const res = solveMertonModel({
        equityValue: 100,
        debtBarrier: 80,
        equityVol: 0.40,
        riskFreeRate: 0.05,
        horizonYears: 1.0,
      });

      expect(res.converged).toBe(true);
      expect(res.equityResidual).toBeLessThan(1e-5);
      expect(res.volResidual).toBeLessThan(1e-5);
      expect(res.assetValue).toBeGreaterThan(100);
      expect(res.assetVol).toBeLessThan(0.40);
      expect(res.assetVol).toBeGreaterThan(0);
      expect(res.impliedSpreadBps).toBeGreaterThan(0);
      expect(res.ddPhysical).toBeGreaterThan(0);
    });

    it('satisfies comparative statics monotonicity w.r.t. D, sigmaE, and E', () => {
      const base = solveMertonModel({
        equityValue: 120,
        debtBarrier: 80,
        equityVol: 0.35,
        riskFreeRate: 0.045,
        horizonYears: 1.0,
      });
      const higherDebt = solveMertonModel({
        equityValue: 120,
        debtBarrier: 110,
        equityVol: 0.35,
        riskFreeRate: 0.045,
        horizonYears: 1.0,
      });
      const higherVol = solveMertonModel({
        equityValue: 120,
        debtBarrier: 80,
        equityVol: 0.55,
        riskFreeRate: 0.045,
        horizonYears: 1.0,
      });
      const higherEq = solveMertonModel({
        equityValue: 200,
        debtBarrier: 80,
        equityVol: 0.35,
        riskFreeRate: 0.045,
        horizonYears: 1.0,
      });

      expect(higherDebt.ddPhysical).toBeLessThan(base.ddPhysical);
      expect(higherDebt.impliedSpreadBps).toBeGreaterThan(base.impliedSpreadBps);

      expect(higherVol.ddPhysical).toBeLessThan(base.ddPhysical);
      expect(higherVol.impliedSpreadBps).toBeGreaterThan(base.impliedSpreadBps);

      expect(higherEq.ddPhysical).toBeGreaterThan(base.ddPhysical);
      expect(higherEq.impliedSpreadBps).toBeLessThan(base.impliedSpreadBps);
    });

    it('handles zero-debt and near-zero equity edge cases gracefully', () => {
      const debtFree = solveMertonModel({
        equityValue: 500,
        debtBarrier: 0,
        equityVol: 0.30,
        riskFreeRate: 0.04,
        horizonYears: 1.0,
      });
      expect(debtFree.converged).toBe(true);
      expect(debtFree.solvencyTier).toBe('DEBT-FREE');
      expect(debtFree.pdPhysical).toBe(0);
      expect(debtFree.impliedSpreadBps).toBe(0);
      expect(debtFree.assetValue).toBe(500);

      const distressed = solveMertonModel({
        equityValue: 0,
        debtBarrier: 100,
        equityVol: 0.80,
        riskFreeRate: 0.04,
        horizonYears: 1.0,
      });
      expect(distressed.converged).toBe(true);
      expect(distressed.solvencyTier).toBe('DISTRESSED');
      expect(distressed.pdPhysical).toBe(1);
    });
  });
});
