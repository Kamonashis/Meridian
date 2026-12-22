import { describe, expect, it } from 'vitest';
import {
  chiSquaredPValue,
  computeOmegaCurve,
  kpssTest,
  runVaRBacktest,
  runVolatilityHorserace,
} from '../validation';
import { createRandn, makeBarsFromCloses, simulateGarch11 } from './test-utils';

function buildReturnsWithExactBreaches(
  totalEval: number,
  breachIndices: number[],
  estWindow = 100,
): number[] {
  const randn = createRandn(777);
  // Estimation window: steady N(0, 0.01) returns -> stable ~2.33% 99% Normal VaR
  const warmup = Array.from({ length: estWindow }, (_, i) => (i % 2 === 0 ? 0.01 : -0.01));
  const breachSet = new Set(breachIndices);
  const evalRets = Array.from({ length: totalEval }, (_, i) => {
    if (breachSet.has(i)) return -0.08; // guaranteed breach
    return 0; // strictly inside VaR threshold
  });
  return [...warmup, ...evalRets];
}

describe('validation.ts — Kupiec POF, Christoffersen IND/CC, Vol Horserace, KPSS & Omega', () => {
  it('matches exact textbook Kupiec LR_POF benchmarks and Basel zones for x=2 (GREEN) and x=10 (RED) over N=250', () => {
    // N=250, p=0.01, x=2 -> LR_POF = 0.1084
    const retsGreen = buildReturnsWithExactBreaches(250, [50, 180], 100);
    const btGreen = runVaRBacktest(retsGreen, 0.99, 100);
    const normGreen = btGreen.find((m) => m.model === 'Normal')!;
    expect(normGreen.nObs).toBe(250);
    expect(normGreen.breaches).toBe(2);
    expect(normGreen.lrPOF).toBeCloseTo(0.1084, 3);
    expect(normGreen.baselZone).toBe('GREEN');
    expect(normGreen.lrCC).toBeCloseTo(normGreen.lrPOF + normGreen.lrIND, 10);

    // N=250, p=0.01, x=10 -> LR_POF = 12.9555
    const retsRed = buildReturnsWithExactBreaches(250, [10, 30, 50, 70, 90, 110, 130, 150, 170, 190], 100);
    const btRed = runVaRBacktest(retsRed, 0.99, 100);
    const normRed = btRed.find((m) => m.model === 'Normal')!;
    expect(normRed.nObs).toBe(250);
    expect(normRed.breaches).toBe(10);
    expect(normRed.lrPOF).toBeCloseTo(12.9555, 2);
    expect(normRed.baselZone).toBe('RED');
    expect(normRed.passPOF).toBe(false);

    // Edge case: x = 0 breaches stays finite
    const retsZero = buildReturnsWithExactBreaches(250, [], 100);
    const normZero = runVaRBacktest(retsZero, 0.99, 100).find((m) => m.model === 'Normal')!;
    expect(normZero.breaches).toBe(0);
    expect(Number.isFinite(normZero.lrPOF)).toBe(true);
    expect(Number.isFinite(normZero.lrIND)).toBe(true);
    expect(Number.isFinite(normZero.lrCC)).toBe(true);
    expect(normZero.baselZone).toBe('GREEN');
  });

  it('Christoffersen IND strongly penalizes clustered breaches versus evenly spaced breaches', () => {
    const clustered = buildReturnsWithExactBreaches(250, [100, 101, 102, 103, 104, 105, 106, 107], 100);
    const spaced = buildReturnsWithExactBreaches(250, [20, 50, 80, 110, 140, 170, 200, 230], 100);

    const resClustered = runVaRBacktest(clustered, 0.99, 100).find((m) => m.model === 'Normal')!;
    const resSpaced = runVaRBacktest(spaced, 0.99, 100).find((m) => m.model === 'Normal')!;

    expect(resClustered.breaches).toBeGreaterThanOrEqual(5);
    expect(resClustered.lrIND).toBeGreaterThan(resSpaced.lrIND + 5);
    expect(resClustered.lrCC).toBeCloseTo(resClustered.lrPOF + resClustered.lrIND, 10);
    expect(resClustered.passIND).toBe(false);
    expect(chiSquaredPValue(0, 1)).toBeCloseTo(1, 6);
    expect(chiSquaredPValue(3.841459, 1)).toBeCloseTo(0.05, 3);
  });

  it('Volatility horserace produces finite QLIKE, Mincer-Zarnowitz R², and Diebold-Mariano comparisons', () => {
    const { returns, variances } = simulateGarch11(650, 1e-5, 0.12, 0.84, 888);
    const closes = [100];
    for (const r of returns) closes.push(closes[closes.length - 1] * Math.exp(r));
    const bars = makeBarsFromCloses(closes).map((b, i) => {
      const s = Math.sqrt(variances[Math.min(variances.length - 1, i)] ?? 1e-4);
      const sp = b.close * s * 0.85;
      return { ...b, high: b.close + sp, low: Math.max(0.01, b.close - sp) };
    });

    const hr = runVolatilityHorserace(bars, returns);
    expect(hr.rows.length).toBe(3);
    for (const row of hr.rows) {
      expect(Number.isFinite(row.qlike)).toBe(true);
      expect(Number.isFinite(row.mse)).toBe(true);
      expect(Number.isFinite(row.mzSlope)).toBe(true);
      expect(Number.isFinite(row.mzRSquared)).toBe(true);
    }
    expect(hr.dmTests.length).toBeGreaterThan(0);
    for (const dm of hr.dmTests) {
      expect(Number.isFinite(dm.dmStat)).toBe(true);
      expect(dm.pValue).toBeGreaterThanOrEqual(0);
      expect(dm.pValue).toBeLessThanOrEqual(1);
    }
  });

  it('KPSS accepts stationary white noise, rejects random walk, and Omega curve passes through 1.0 near mean', () => {
    const randn = createRandn(999);
    const wn = Array.from({ length: 400 }, () => randn());
    expect(kpssTest(wn, 'level').stationary5pct).toBe(true);

    const rw = [0];
    for (let i = 1; i < 400; i++) rw.push(rw[i - 1] + randn());
    expect(kpssTest(rw, 'level').stationary5pct).toBe(false);

    // Zero-mean symmetric returns => Omega(0) = 1.0
    const sym = Array.from({ length: 200 }, (_, i) => (i % 2 === 0 ? 0.01 : -0.01));
    const omega = computeOmegaCurve(sym);
    const zeroIdx = omega.thresholdsAnn.findIndex((t) => Math.abs(t) < 1e-6);
    expect(zeroIdx).toBeGreaterThanOrEqual(0);
    expect(omega.omegaValues[zeroIdx]).toBeCloseTo(1.0, 6);
  });
});
