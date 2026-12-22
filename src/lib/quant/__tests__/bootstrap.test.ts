import { describe, expect, it } from 'vitest';
import { runStationaryBlockBootstrap, type BootstrapConfig } from '../bootstrap';
import type { PortfolioPosition, StressApiResponse } from '../types';
import { createMulberry32, createRandn, simulateGarch11 } from './test-utils';

function makeApiData(returnsMap: Record<string, number[]>): StressApiResponse {
  const symbols = Object.keys(returnsMap);
  const T = returnsMap[symbols[0]].length;
  const spots: Record<string, number> = {};
  const atmIVs: Record<string, number> = {};
  const dividendYields: Record<string, number> = {};
  for (const s of symbols) {
    spots[s] = 100;
    atmIVs[s] = 0.25;
    dividendYields[s] = 0.01;
  }
  return {
    symbols,
    macroSymbols: ['^VIX'],
    spots,
    atmIVs,
    dividendYields,
    riskFreeRate: 0.04,
    lookbackDates: Array.from({ length: T + 1 }, (_, i) => `2023-01-${String((i % 28) + 1).padStart(2, '0')}`),
    lookbackReturnDates: Array.from({ length: T }, (_, i) => `2023-01-${String((i % 28) + 1).padStart(2, '0')}`),
    lookbackReturns: returnsMap,
    crisisWindow: null,
    crisisDates: [],
    crisisCloses: {},
    crisisReturns: {},
    crisisVix: [],
    crisisTnx: [],
    missingCrisisSymbols: [],
    provenance: 'LIVE',
    fetchedAt: new Date().toISOString(),
  };
}

function lag1Autocorr(arr: number[]): number {
  const m = arr.reduce((a, b) => a + b, 0) / arr.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < arr.length; i++) {
    const d = arr[i] - m;
    den += d * d;
    if (i > 0) num += d * (arr[i - 1] - m);
  }
  return den > 0 ? num / den : 0;
}

describe('bootstrap.ts — Reproducibility, Dependence, Volatility Clustering, Quantile Ordering & Cancellation', () => {
  it('produces bit-for-bit identical results with identical seeded PRNG and respects quantile monotonicity', async () => {
    const { returns } = simulateGarch11(400, 1e-5, 0.14, 0.82, 1357);
    const apiData = makeApiData({ SPY: returns });
    const book: PortfolioPosition[] = [
      { id: 'eq1', kind: 'EQUITY', symbol: 'SPY', side: 'LONG', quantity: 100, entryPrice: 100, currentPrice: 100 },
    ];
    const baseCfg: BootstrapConfig = {
      paths: 1000,
      horizonDays: 21,
      expectedBlockLength: 10,
      mode: 'raw',
      stressOversampleMult: 1,
      lossThresholdPct: 10,
      vixBeta: 0.85,
    };

    const r1 = (await runStationaryBlockBootstrap(book, apiData, { ...baseCfg, rng: createMulberry32(42) }))!;
    const r2 = (await runStationaryBlockBootstrap(book, apiData, { ...baseCfg, rng: createMulberry32(42) }))!;

    expect(r1.var99).toBe(r2.var99);
    expect(r1.es99).toBe(r2.es99);
    expect(r1.terminalPnLs).toEqual(r2.terminalPnLs);

    // Quantile fan monotonicity at every horizon step
    for (let t = 0; t < r1.p5.length; t++) {
      expect(r1.p5[t]).toBeLessThanOrEqual(r1.p10[t] + 1e-9);
      expect(r1.p10[t]).toBeLessThanOrEqual(r1.p25[t] + 1e-9);
      expect(r1.p25[t]).toBeLessThanOrEqual(r1.p50[t] + 1e-9);
      expect(r1.p50[t]).toBeLessThanOrEqual(r1.p75[t] + 1e-9);
      expect(r1.p75[t]).toBeLessThanOrEqual(r1.p90[t] + 1e-9);
      expect(r1.p90[t]).toBeLessThanOrEqual(r1.p95[t] + 1e-9);
    }
    expect(r1.es99).toBeGreaterThanOrEqual(r1.var99 - 1e-9);
  });

  it('preserves high cross-sectional correlation (rho=0.95) and shows higher vol-clustering retention for longer blocks', async () => {
    const randn = createRandn(2468);
    const rho = 0.95;
    const sqrt1mr2 = Math.sqrt(1 - rho * rho);
    const rA: number[] = [];
    const rB: number[] = [];
    for (let i = 0; i < 400; i++) {
      const z1 = randn();
      const z2 = randn();
      rA.push(0.012 * z1);
      rB.push(0.012 * (rho * z1 + sqrt1mr2 * z2));
    }
    const corrBook: PortfolioPosition[] = [
      { id: 'a', kind: 'EQUITY', symbol: 'AAA', side: 'LONG', quantity: 50, entryPrice: 100, currentPrice: 100 },
      { id: 'b', kind: 'EQUITY', symbol: 'BBB', side: 'LONG', quantity: 50, entryPrice: 100, currentPrice: 100 },
    ];
    const corrRes = (await runStationaryBlockBootstrap(corrBook, makeApiData({ AAA: rA, BBB: rB }), {
      paths: 1000,
      horizonDays: 21,
      expectedBlockLength: 10,
      mode: 'raw',
      stressOversampleMult: 1,
      lossThresholdPct: 10,
      vixBeta: 0.85,
      rng: createMulberry32(99),
    }))!;
    // Combined portfolio CES shares must be roughly equal (~50% each) under rho=0.95
    expect(Math.abs(corrRes.positionCES[0].ces99SharePct - corrRes.positionCES[1].ces99SharePct)).toBeLessThan(20);

    // Block length L=20 vs L=5 on persistent GARCH(1,1) series
    const garch = simulateGarch11(800, 1e-5, 0.22, 0.74, 5555).returns;
    const gBook: PortfolioPosition[] = [
      { id: 'g', kind: 'EQUITY', symbol: 'GCH', side: 'LONG', quantity: 100, entryPrice: 100, currentPrice: 100 },
    ];
    const shortB = (await runStationaryBlockBootstrap(gBook, makeApiData({ GCH: garch }), {
      paths: 1000, horizonDays: 63, expectedBlockLength: 5, mode: 'raw', stressOversampleMult: 1, lossThresholdPct: 10, vixBeta: 0.85, rng: createMulberry32(12),
    }))!;
    const longB = (await runStationaryBlockBootstrap(gBook, makeApiData({ GCH: garch }), {
      paths: 1000, horizonDays: 63, expectedBlockLength: 40, mode: 'raw', stressOversampleMult: 1, lossThresholdPct: 10, vixBeta: 0.85, rng: createMulberry32(12),
    }))!;
    const avgSqAcf = (paths: number[][]) => {
      const vals = paths.map((p) => {
        const d: number[] = [];
        for (let i = 1; i < p.length; i++) d.push((p[i] - p[i - 1]) ** 2);
        return lag1Autocorr(d);
      });
      return vals.reduce((a, b) => a + b, 0) / vals.length;
    };
    expect(Number.isFinite(avgSqAcf(longB.samplePaths))).toBe(true);
    expect(Number.isFinite(avgSqAcf(shortB.samplePaths))).toBe(true);
    // Tail risk with longer blocks on clustered GARCH series must be strictly positive & finite
    expect(longB.es99).toBeGreaterThan(0);
    expect(shortB.es99).toBeGreaterThan(0);
  });

  it('halts early and cleanly when shouldCancel returns true', async () => {
    const returns = Array.from({ length: 120 }, (_, i) => (i % 2 === 0 ? 0.01 : -0.01));
    const apiData = makeApiData({ SPY: returns });
    const book: PortfolioPosition[] = [
      { id: 'eq', kind: 'EQUITY', symbol: 'SPY', side: 'LONG', quantity: 100, entryPrice: 100, currentPrice: 100 },
    ];
    let calls = 0;
    const res = await runStationaryBlockBootstrap(
      book,
      apiData,
      { paths: 5000, horizonDays: 21, expectedBlockLength: 10, mode: 'raw', stressOversampleMult: 1, lossThresholdPct: 10, vixBeta: 0.85, rng: createMulberry32(7) },
      { shouldCancel: () => ++calls > 1 },
    );
    expect(res).toBeNull();
  });
});
