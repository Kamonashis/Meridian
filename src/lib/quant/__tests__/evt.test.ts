import { describe, expect, it } from 'vitest';
import {
  computeEVTVaRES,
  computeHillEstimator,
  computeMeanExcessPlot,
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

  it('Hill estimator recovers true Pareto Type I tail index alpha=3.0 (xi=1/3)', () => {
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
    }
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
  });
});
