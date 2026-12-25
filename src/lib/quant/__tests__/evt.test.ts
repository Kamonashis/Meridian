import { describe, expect, it } from 'vitest';
import {
  computeEVTVaRES,
  computeGpdMeanExcessLine,
  computeHillEstimator,
  computeMeanExcessPlot,
  computeRollingBreachStats,
  computeRollingVaR,
  computeSurvivalDiagnostics,
  computeTailLossDistribution,
  computeVaRComparison,
  fitGPD,
} from '../evt';
import { createMulberry32, createRandn, createStudentT } from './test-utils';

describe('evt.ts — VaR/ES Ordering, Hill Tail Index & POT-GPD', () => {
  it('enforces ES >= VaR and monotonic VaR99.5 >= VaR99 >= VaR95 and normal parametric constants', () => {
    const randn = createRandn(111);
    const sigma = 0.015;
    const normRets = Array.from({ length: 5000 }, () => sigma * randn());

    const v95 = computeVaRComparison(normRets, 0.95);
    const v99 = computeVaRComparison(normRets, 0.99);
    const v995 = computeVaRComparison(normRets, 0.995);

    expect(v95.parametricVaR).toBeCloseTo(1.6449 * sigma, 3);
    expect(v99.parametricVaR).toBeCloseTo(2.3263 * sigma, 3);

    for (const v of [v95, v99, v995]) {
      expect(v.historicalES).toBeGreaterThanOrEqual(v.historicalVaR - 1e-12);
      expect(v.parametricES).toBeGreaterThanOrEqual(v.parametricVaR - 1e-12);
      expect(v.evtES).toBeGreaterThanOrEqual(v.evtVaR - 1e-12);
    }
    expect(v99.historicalVaR).toBeGreaterThanOrEqual(v95.historicalVaR);
    expect(v995.historicalVaR).toBeGreaterThanOrEqual(v99.historicalVaR);

    // Fat-tailed Student-t(4)
    const student = createStudentT(222, 4);
    const tRets = Array.from({ length: 3000 }, () => 0.01 * student());
    const t99 = computeVaRComparison(tRets, 0.99);
    expect(t99.evtES).toBeGreaterThanOrEqual(t99.evtVaR);
    expect(t99.evtVaR).toBeGreaterThan(t99.parametricVaR);
  });

  it('Hill estimator recovers true Pareto Type I tail index alpha=3.0 (xi=1/3) with valid 95% CIs', () => {
    const rand = createMulberry32(333);
    const trueAlpha = 3.0;
    const samples = Array.from({ length: 3000 }, () => {
      const u = Math.max(1e-9, rand());
      return Math.pow(u, -1 / trueAlpha);
    });

    const hill = computeHillEstimator(samples, 220);
    const midValues: number[] = [];
    for (let i = 0; i < hill.ks.length; i++) {
      const k = hill.ks[i];
      if (k >= 60 && k <= 200) midValues.push(hill.alpha[i]);
      expect(hill.xiLower[i]).toBeLessThanOrEqual(hill.xi[i] + 1e-12);
      expect(hill.xiUpper[i]).toBeGreaterThanOrEqual(hill.xi[i] - 1e-12);
      expect(hill.alphaLower[i]).toBeLessThanOrEqual(hill.alpha[i] + 1e-12);
      expect(hill.alphaUpper[i]).toBeGreaterThanOrEqual(hill.alpha[i] - 1e-12);
    }
    expect(hill.plateauStartK).toBeLessThanOrEqual(hill.stableK);
    expect(hill.stableK).toBeLessThanOrEqual(hill.plateauEndK);
    const avgAlpha = midValues.reduce((a, b) => a + b, 0) / midValues.length;
    expect(Math.abs(avgAlpha - trueAlpha)).toBeLessThan(0.35);
  });

  it('POT-GPD fitter recovers synthetic GPD(beta=0.02, xi=0.25) and handles exponential limit xi->0', () => {
    const rand = createMulberry32(444);
    const trueBeta = 0.02;
    const trueXi = 0.25;
    const nExceed = 2000;
    const nTotal = 20000; // threshold quantile = 0.90

    // Construct full loss array with 18,000 bulk losses <= u=0.01 (pinned at u) + 2,000 exact GPD exceedances > u=0.01
    const u = 0.01;
    const losses: number[] = Array.from({ length: nTotal - nExceed }, () => u);
    for (let i = 0; i < nExceed; i++) {
      const p = Math.min(0.999999, Math.max(1e-9, rand()));
      const y = (trueBeta / trueXi) * (Math.pow(1 - p, -trueXi) - 1);
      losses.push(u + y);
    }

    const fit = fitGPD(losses, 0.90);
    expect(fit.threshold).toBeCloseTo(u, 5);
    expect(fit.logLik).toBeGreaterThan(-1e6);
    expect(Math.abs(fit.xi - trueXi)).toBeLessThan(0.08);
    expect(Math.abs(fit.beta - trueBeta)).toBeLessThan(0.004);

    const { varValue, esValue } = computeEVTVaRES(fit, 0.99);
    const tailRatio = (1 - 0.90) / (1 - 0.99); // 10
    const analyticalVaR = u + (trueBeta / trueXi) * (Math.pow(tailRatio, trueXi) - 1);
    const analyticalES = (analyticalVaR + trueBeta - trueXi * u) / (1 - trueXi);
    expect(Math.abs(varValue - analyticalVaR) / analyticalVaR).toBeLessThan(0.06);
    expect(Math.abs(esValue - analyticalES) / analyticalES).toBeLessThan(0.10);

    // Exponential limit (xi = 0)
    const randExp = createMulberry32(555);
    const expLosses: number[] = new Array(4500).fill(0.01);
    for (let i = 0; i < 500; i++) {
      const p = Math.min(0.999999, randExp());
      expLosses.push(0.01 - 0.02 * Math.log(1 - p));
    }
    const expFit = fitGPD(expLosses, 0.90);
    const expRisk = computeEVTVaRES(expFit, 0.99);
    expect(Number.isFinite(expFit.xi)).toBe(true);
    expect(Number.isFinite(expFit.beta)).toBe(true);
    expect(Number.isFinite(expRisk.varValue)).toBe(true);
    expect(Number.isFinite(expRisk.esValue)).toBe(true);
    expect(expRisk.esValue).toBeGreaterThanOrEqual(expRisk.varValue);

    const me = computeMeanExcessPlot(losses, 20);
    expect(me.thresholds.length).toBeGreaterThan(5);
    for (let i = 0; i < me.thresholds.length; i++) {
      expect(me.ciLower[i]).toBeLessThanOrEqual(me.meanExcesses[i] + 1e-12);
      expect(me.ciUpper[i]).toBeGreaterThanOrEqual(me.meanExcesses[i] - 1e-12);
      expect(me.se[i]).toBeGreaterThanOrEqual(0);
    }

    const line = computeGpdMeanExcessLine(fit, 0.08, 10);
    expect(line.length).toBe(11);
    expect(line[0][0]).toBeCloseTo(fit.threshold, 8);
    expect(line[line.length - 1][1]).toBeGreaterThan(line[0][1]); // upward slope for xi > 0
  });

  it('survival diagnostics and tail loss distribution produce ordered valid curves and handle empty inputs', () => {
    const student = createStudentT(777, 4);
    const rets = Array.from({ length: 600 }, () => 0.012 * student());
    const losses = rets.map((r) => -r);
    const gpd = fitGPD(losses, 0.92);

    const surv = computeSurvivalDiagnostics(gpd, 0.99);
    expect(surv.empiricalPoints.length).toBe(gpd.nExceed);
    expect(surv.gpdCurve.length).toBeGreaterThan(10);
    expect(surv.expCurve.length).toBeGreaterThan(10);
    for (let i = 0; i < surv.empiricalPoints.length; i++) {
      expect(surv.ciLower[i][1]).toBeLessThanOrEqual(surv.empiricalPoints[i][1] + 1e-12);
      expect(surv.ciUpper[i][1]).toBeGreaterThanOrEqual(surv.empiricalPoints[i][1] - 1e-12);
    }
    expect(surv.varExceedance).not.toBeNull();
    expect(surv.varSurvivalTarget).toBeGreaterThan(0);

    // GPD survival curve must be monotonically non-increasing
    for (let i = 1; i < surv.gpdCurve.length; i++) {
      expect(surv.gpdCurve[i][1]).toBeLessThanOrEqual(surv.gpdCurve[i - 1][1] + 1e-12);
    }

    const dist = computeTailLossDistribution(losses, gpd, 28);
    expect(dist.bins.length).toBe(28);
    expect(dist.normalCurve.length).toBeGreaterThan(30);
    expect(dist.gpdTailCurve.length).toBeGreaterThan(10);
    expect(dist.maxDensity).toBeGreaterThan(0);

    // Empty edge cases
    const emptyFit = fitGPD([], 0.95);
    expect(computeSurvivalDiagnostics(emptyFit, 0.99).empiricalPoints).toHaveLength(0);
    expect(computeTailLossDistribution([], emptyFit).bins).toHaveLength(0);
    expect(computeGpdMeanExcessLine(emptyFit, 0.1)).toHaveLength(0);
  });

  it('rolling breach stats accurately count warmup bars, breaches, and expected ratios', () => {
    const randn = createRandn(909);
    const rets = Array.from({ length: 240 }, () => 0.015 * randn());
    // Inject 2 extreme crash days inside the post-warmup region
    rets[200] = -0.09;
    rets[220] = -0.11;
    const rolling = computeRollingVaR(rets, 80, 0.99, 0.95);
    const stats = computeRollingBreachStats(rets, rolling, 0.99);

    expect(stats.warmupBars).toBe(80);
    expect(stats.effectiveObs).toBe(160);
    expect(stats.expectedBreaches).toBeCloseTo(1.6, 5);
    expect(stats.evtBreaches).toBeGreaterThanOrEqual(2);
    expect(stats.evtRatio).toBeCloseTo(stats.evtBreaches / stats.expectedBreaches, 5);
    expect(stats.esBreaches).toBeLessThanOrEqual(stats.evtBreaches);
  });
});

