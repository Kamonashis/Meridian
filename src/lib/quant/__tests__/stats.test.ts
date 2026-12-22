import { describe, expect, it } from 'vitest';
import {
  adfTest,
  computeCorrelogram,
  computeLogReturns,
  computeMoments,
  computeNormalQQ,
  computeRollingBetaAlpha,
  mean,
  normalCdf,
  normalInvCdf,
  pearsonCorrelation,
  spearmanCorrelation,
  variance,
} from '../stats';
import { createRandn, createStudentT } from './test-utils';

describe('stats.ts — Analytical Benchmarks & Diagnostics', () => {
  it('computes exact log returns ln(P_t / P_{t-1}) and sample moments', () => {
    const prices = [100, 110, 99, 108.9];
    const rets = computeLogReturns(prices);
    expect(rets).toHaveLength(3);
    expect(rets[0]).toBeCloseTo(Math.log(1.1), 12);
    expect(rets[1]).toBeCloseTo(Math.log(0.9), 12);
    expect(rets[2]).toBeCloseTo(Math.log(1.1), 12);

    const arr = [1, 2, 3, 4, 5];
    expect(mean(arr)).toBeCloseTo(3, 12);
    expect(variance(arr, 1)).toBeCloseTo(2.5, 12);
    expect(variance(arr, 0)).toBeCloseTo(2.0, 12);

    // Seeded N=10,000 standard normal moments
    const randn = createRandn(101);
    const z = Array.from({ length: 10_000 }, () => randn());
    const m = computeMoments(z, 252, 0);
    expect(Math.abs(m.mean)).toBeLessThan(0.03);
    expect(Math.abs(m.stdDev - 1)).toBeLessThan(0.03);
    expect(Math.abs(m.skewness)).toBeLessThan(0.08);
    expect(Math.abs(m.excessKurtosis)).toBeLessThan(0.15);
  });

  it('normalCdf / normalInvCdf round-trip across interior and extreme tails', () => {
    for (const p of [0.001, 0.01, 0.025, 0.05, 0.25, 0.5, 0.75, 0.95, 0.975, 0.99, 0.999]) {
      expect(normalCdf(normalInvCdf(p))).toBeCloseTo(p, 5);
    }
    expect(normalInvCdf(0.95)).toBeCloseTo(1.6448536, 5);
    expect(normalInvCdf(0.99)).toBeCloseTo(2.3263479, 5);
  });

  it('Jarque-Bera fails to reject normal sample (p > 0.05) and rejects Student-t(4) / skewed sample (p < 0.01)', () => {
    const randn = createRandn(303);
    const normalSample = Array.from({ length: 2000 }, () => randn());
    const jbNorm = computeMoments(normalSample);
    expect(jbNorm.jbPValue).toBeGreaterThan(0.05);

    const studentDraw = createStudentT(404, 4);
    const fatTail = Array.from({ length: 2000 }, () => studentDraw());
    const jbFat = computeMoments(fatTail);
    expect(jbFat.excessKurtosis).toBeGreaterThan(1.0);
    expect(jbFat.jbPValue).toBeLessThan(0.01);

    const skewed = normalSample.map((x) => Math.exp(0.6 * x) - 1);
    const jbSkew = computeMoments(skewed);
    expect(jbSkew.jbPValue).toBeLessThan(0.01);
  });

  it('ADF test fails to reject unit root on random walk and strongly rejects on white noise & AR(1) phi=0.5', () => {
    const randn = createRandn(505);
    const rw: number[] = [100];
    for (let i = 1; i < 600; i++) rw.push(rw[i - 1] + randn());
    const resRW = adfTest(rw);
    expect(resRW.stationary5pct).toBe(false);
    expect(resRW.pValueApprox).toBeGreaterThan(0.05);

    const wn = Array.from({ length: 600 }, () => randn());
    const resWN = adfTest(wn);
    expect(resWN.stationary5pct).toBe(true);
    expect(resWN.pValueApprox).toBeLessThan(0.05);

    const ar1: number[] = [0];
    for (let i = 1; i < 600; i++) ar1.push(0.5 * ar1[i - 1] + randn());
    const resAR1 = adfTest(ar1);
    expect(resAR1.stationary5pct).toBe(true);
    expect(resAR1.pValueApprox).toBeLessThan(0.05);
  });

  it('ACF & PACF match theoretical AR(1) phi=0.7 decay and cutoff', () => {
    const randn = createRandn(606);
    const phi = 0.7;
    const x: number[] = [0];
    for (let i = 1; i < 2000; i++) x.push(phi * x[i - 1] + randn());

    const corr = computeCorrelogram(x, 12);
    expect(corr.acf[0]).toBeCloseTo(phi, 1);
    for (let k = 1; k <= 5; k++) {
      expect(Math.abs(corr.acf[k - 1] - Math.pow(phi, k))).toBeLessThan(0.09);
    }
    expect(corr.pacf[0]).toBeCloseTo(phi, 1);
    const band = 1.96 / Math.sqrt(x.length);
    let insideCount = 0;
    for (let k = 2; k <= 10; k++) {
      if (Math.abs(corr.pacf[k - 1]) <= band * 1.15) insideCount += 1;
    }
    expect(insideCount).toBeGreaterThanOrEqual(8);
  });

  it('Pearson, Spearman, and rolling OLS beta/alpha recover exact relationships', () => {
    const x = Array.from({ length: 50 }, (_, i) => -2 + i * 0.15);
    const linearY = x.map((v) => 3.5 * v - 7);
    expect(pearsonCorrelation(x, linearY)).toBeCloseTo(1.0, 10);

    const expY = x.map((v) => Math.exp(v));
    expect(spearmanCorrelation(x, expY)).toBeCloseTo(1.0, 10);
    expect(pearsonCorrelation(x, expY)).toBeLessThan(0.95);

    const randn = createRandn(707);
    const rm = Array.from({ length: 200 }, () => 0.012 * randn());
    const trueAlpha = 0.001;
    const trueBeta = 1.5;
    const ri = rm.map((r) => trueAlpha + trueBeta * r);

    const roll = computeRollingBetaAlpha(ri, rm, 63);
    const lastIdx = rm.length - 1;
    expect(roll.beta[lastIdx]).toBeCloseTo(trueBeta, 6);
    expect((roll.alphaAnnualized[lastIdx] ?? 0) / 252).toBeCloseTo(trueAlpha, 6);
    expect(roll.rSquared[lastIdx]).toBeCloseTo(1.0, 6);
  });

  it('computeNormalQQ produces linear slope matching sample std and intercept matching mean', () => {
    const randn = createRandn(808);
    const sample = Array.from({ length: 500 }, () => 0.002 + 0.02 * randn());
    const qq = computeNormalQQ(sample);
    expect(qq.points.length).toBeGreaterThan(100);
    expect(qq.slope).toBeCloseTo(0.02, 2);
    expect(qq.intercept).toBeCloseTo(0.002, 2);
  });
});
