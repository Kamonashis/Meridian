import { describe, expect, it } from 'vitest';
import { blackScholesGreeks, timeToExpiryYears } from '../options';
import {
  choleskyDecompose,
  computeCorrelationRiskAnalysis,
  evaluatePortfolioShock,
  jacobiEigenSymmetric,
  repairPSDCorrelation,
  runHistoricalCrisisReplay,
  shrinkCorrelationMatrix,
} from '../stress';
import type { PortfolioPosition, StressApiResponse } from '../types';
import { createRandn, isSymmetric, matMulLT, maxMatrixAbsDiff } from './test-utils';

describe('stress.ts — Full Reval vs Taylor, PSD Repair, Shrinkage, Euler CES & Crisis Backfill', () => {
  it('Taylor residual is tiny for small shocks and widens materially for large crashes on long ATM options', () => {
    const expiryDate = '2027-06-18';
    const T = timeToExpiryYears(expiryDate);
    const callPx = blackScholesGreeks('call', 100, 100, T, 0.04, 0.25, 0.01).price;
    const book: PortfolioPosition[] = [
      {
        id: 'opt1',
        kind: 'OPTION',
        symbol: 'SPY',
        optionType: 'CALL',
        side: 'LONG',
        strike: 100,
        expiryDate,
        contracts: 10,
        multiplier: 100,
        entryPrice: callPx,
        currentPrice: callPx,
        impliedVol: 0.25,
        dividendYield: 0.01,
      },
    ];

    const tiny = evaluatePortfolioShock(book, { SPY: 100 }, 0.04, {
      globalSpotShockPct: 0.5,
      parallelIvShiftVolPts: 0,
      skewTiltVolPts: 0,
      rateShiftBps: 0,
      horizonDays: 0,
      spotVolCoupling: false,
      spotVolKappa: 0,
    });
    const crash = evaluatePortfolioShock(book, { SPY: 100 }, 0.04, {
      globalSpotShockPct: -35,
      parallelIvShiftVolPts: 0,
      skewTiltVolPts: 0,
      rateShiftBps: 0,
      horizonDays: 0,
      spotVolCoupling: false,
      spotVolKappa: 0,
    });

    expect(Math.abs(tiny.convexityResidual) / Math.max(1, Math.abs(tiny.fullPnL))).toBeLessThan(0.02);
    expect(Math.abs(crash.convexityResidual)).toBeGreaterThan(Math.abs(tiny.convexityResidual) * 100);
    // Exact full repricing cannot lose more than option premium paid
    expect(crash.shockedValue).toBeGreaterThanOrEqual(0);
  });

  it('repairs classic non-PSD correlation matrix via Jacobi flooring and satisfies LL^T = R_PSD', () => {
    const rBad = [
      [1, 0.9, 0.9],
      [0.9, 1, -0.9],
      [0.9, -0.9, 1],
    ];
    const { repaired, minEigenBefore, wasRepaired } = repairPSDCorrelation(rBad, 1e-8);
    expect(wasRepaired).toBe(true);
    expect(minEigenBefore).toBeLessThan(0);
    expect(isSymmetric(repaired)).toBe(true);
    for (let i = 0; i < 3; i++) expect(repaired[i][i]).toBeCloseTo(1.0, 10);

    const { eigenvalues } = jacobiEigenSymmetric(repaired);
    expect(Math.min(...eigenvalues)).toBeGreaterThanOrEqual(0);

    const L = choleskyDecompose(repaired);
    const recon = matMulLT(L);
    expect(maxMatrixAbsDiff(recon, repaired)).toBeLessThan(1e-6);
  });

  it('correlation shrinkage handles lambda=0/1, reduces diversification ratio monotonically, and preserves exact Euler CES additivity', () => {
    const randn = createRandn(2468);
    const mkt = Array.from({ length: 252 }, () => 0.01 * randn());
    const rA = mkt.map((m) => 0.4 * m + 0.01 * randn());
    const rB = mkt.map((m) => -0.3 * m + 0.01 * randn());
    const rC = mkt.map((m) => 0.2 * m + 0.012 * randn());

    const R0 = [
      [1, -0.2, 0.1],
      [-0.2, 1, 0.0],
      [0.1, 0.0, 1],
    ];
    expect(maxMatrixAbsDiff(shrinkCorrelationMatrix(R0, 0), R0)).toBeLessThan(1e-12);
    const R1 = shrinkCorrelationMatrix(R0, 1);
    expect(R1[0][1]).toBeCloseTo(1, 10);
    expect(R1[1][2]).toBeCloseTo(1, 10);

    const book: PortfolioPosition[] = [
      { id: 'a', kind: 'EQUITY', symbol: 'AAA', side: 'LONG', quantity: 100, entryPrice: 100, currentPrice: 100 },
      { id: 'b', kind: 'EQUITY', symbol: 'BBB', side: 'LONG', quantity: 100, entryPrice: 100, currentPrice: 100 },
      { id: 'c', kind: 'EQUITY', symbol: 'CCC', side: 'LONG', quantity: 100, entryPrice: 100, currentPrice: 100 },
    ];
    const spots = { AAA: 100, BBB: 100, CCC: 100 };
    const rets = { AAA: rA, BBB: rB, CCC: rC };

    const low = computeCorrelationRiskAnalysis(book, spots, 0.04, rets, null, { lambda: 0, useStressRegimeSwap: false });
    const mid = computeCorrelationRiskAnalysis(book, spots, 0.04, rets, null, { lambda: 0.5, useStressRegimeSwap: false });
    const high = computeCorrelationRiskAnalysis(book, spots, 0.04, rets, null, { lambda: 1.0, useStressRegimeSwap: false });

    expect(mid.stressedDivRatio).toBeLessThanOrEqual(low.stressedDivRatio + 1e-8);
    expect(high.stressedDivRatio).toBeLessThanOrEqual(mid.stressedDivRatio + 1e-8);
    // stress.ts defines diversification benefit = 1 - sigma_p / sum(|d_i|*sigma_i) => 0 at lambda=1
    expect(high.stressedDivRatio).toBeCloseTo(0.0, 3);

    // Exact Euler CES additivity: sum(CES_i) === parametric 99% ES ($)
    const sumBaseCES = mid.eulerRows.reduce((s, r) => s + r.baseCES, 0);
    const sumStressedCES = mid.eulerRows.reduce((s, r) => s + r.stressedCES, 0);
    expect(Math.abs(sumBaseCES - mid.baseEs99)).toBeLessThan(1e-6);
    expect(Math.abs(sumStressedCES - mid.stressedEs99)).toBeLessThan(1e-6);
  });

  it('historical crisis replay backfills post-IPO assets via OLS beta proxy and flags backfilledSymbols', () => {
    const spyLookback = Array.from({ length: 120 }, (_, i) => Math.sin(i * 0.2) * 0.01);
    const ipoLookback = spyLookback.map((r) => 1.5 * r);
    const apiData: StressApiResponse = {
      symbols: ['SPY', 'NEWCO'],
      macroSymbols: ['^VIX'],
      spots: { SPY: 100, NEWCO: 50 },
      atmIVs: { SPY: 0.2, NEWCO: 0.4 },
      dividendYields: { SPY: 0.015, NEWCO: 0 },
      riskFreeRate: 0.04,
      lookbackDates: Array.from({ length: 121 }, (_, i) => `2024-01-${String(i + 1).padStart(2, '0')}`),
      lookbackReturnDates: Array.from({ length: 120 }, (_, i) => `2024-01-${String(i + 2).padStart(2, '0')}`),
      lookbackReturns: { SPY: spyLookback, NEWCO: ipoLookback },
      crisisWindow: { start: '2020-02-19', end: '2020-03-23' },
      crisisDates: ['2020-02-19', '2020-02-20', '2020-02-21', '2020-02-24'],
      crisisCloses: { SPY: [338, 330, 320, 310], '^GSPC': [3380, 3300, 3200, 3100], NEWCO: [null, null, null, null] },
      crisisReturns: { SPY: [-0.02, -0.03, -0.03], '^GSPC': [-0.02, -0.03, -0.03], NEWCO: [null, null, null] },
      crisisVix: [15, 22, 30, 42],
      crisisTnx: [1.5, 1.4, 1.2, 0.9],
      missingCrisisSymbols: ['NEWCO'],
      provenance: 'LIVE',
      fetchedAt: new Date().toISOString(),
    };
    apiData.lookbackReturns['^GSPC'] = spyLookback;
    const book: PortfolioPosition[] = [
      { id: 'new', kind: 'EQUITY', symbol: 'NEWCO', side: 'LONG', quantity: 100, entryPrice: 50, currentPrice: 50 },
    ];
    const replay = runHistoricalCrisisReplay(book, apiData, { vixBeta: 0.85, mode: 'frozen' });
    expect(replay.backfilledSymbols).toContain('NEWCO');
    expect(replay.endPnL).toBeLessThan(0);
    expect(replay.cumPnL.every((v) => Number.isFinite(v))).toBe(true);
  });
});
