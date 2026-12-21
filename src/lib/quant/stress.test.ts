import test from 'node:test';
import assert from 'node:assert/strict';
import type { PortfolioPosition, StressApiResponse } from './types';
import {
  computeCorrelationRiskAnalysis,
  evaluatePortfolioShock,
  repairPSDCorrelation,
  runHistoricalCrisisReplay,
  shrinkCorrelationMatrix,
} from './stress';
import { runStationaryBlockBootstrap } from './bootstrap';

function makeMockStressData(): StressApiResponse {
  const n = 120;
  const dates: string[] = [];
  const retA: number[] = [];
  const retB: number[] = [];
  const retGspc: number[] = [];
  const retVix: number[] = [];

  for (let i = 0; i < n; i++) {
    const d = new Date(Date.UTC(2024, 0, 1 + i));
    dates.push(d.toISOString().slice(0, 10));
    if (i > 0) {
      const m = 0.01 * Math.sin(i * 0.4) - (i % 19 === 0 ? 0.03 : 0);
      retGspc.push(m);
      retA.push(1.2 * m + 0.004 * Math.cos(i * 0.9));
      retB.push(0.4 * m - 0.005 * Math.sin(i * 0.7));
      retVix.push(-3.0 * m);
    }
  }

  return {
    symbols: ['AAA', 'BBB'],
    macroSymbols: ['^GSPC', '^VIX', '^TNX', '^IRX'],
    spots: { AAA: 200, BBB: 100 },
    atmIVs: { AAA: 0.30, BBB: 0.22 },
    dividendYields: { AAA: 0.01, BBB: 0.01 },
    riskFreeRate: 0.045,
    lookbackDates: dates,
    lookbackReturnDates: dates.slice(1),
    lookbackReturns: {
      AAA: retA,
      BBB: retB,
      '^GSPC': retGspc,
      '^VIX': retVix,
    },
    crisisWindow: { start: dates[0], end: dates[20] },
    crisisDates: dates.slice(0, 21),
    crisisCloses: {
      AAA: dates.slice(0, 21).map((_, i) => 200 * Math.exp(-0.01 * i)),
      BBB: dates.slice(0, 21).map(() => null),
      '^GSPC': dates.slice(0, 21).map((_, i) => 4000 * Math.exp(-0.015 * i)),
    },
    crisisReturns: {
      AAA: dates.slice(0, 21).map((_, i) => (i === 0 ? null : -0.01)),
      BBB: dates.slice(0, 21).map(() => null),
      '^GSPC': dates.slice(0, 21).map((_, i) => (i === 0 ? null : -0.015)),
    },
    crisisVix: dates.slice(0, 21).map((_, i) => 15 + i * 2),
    crisisTnx: dates.slice(0, 21).map(() => 4.2),
    missingCrisisSymbols: ['BBB'],
    provenance: 'LIVE',
    fetchedAt: new Date().toISOString(),
  };
}

test('stress: nonlinear revaluation & 2nd-order Taylor decomposition capture convexity residual', () => {
  const positions: PortfolioPosition[] = [
    { id: 'eq1', kind: 'EQUITY', symbol: 'AAA', side: 'LONG', quantity: 100, entryPrice: 190, currentPrice: 200 },
    {
      id: 'opt1',
      kind: 'OPTION',
      symbol: 'AAA',
      optionType: 'PUT',
      side: 'LONG',
      strike: 195,
      expiryDate: '2027-06-18',
      contracts: 1,
      multiplier: 100,
      entryPrice: 10,
      currentPrice: 10,
      impliedVol: 0.30,
      dividendYield: 0.01,
    },
  ];
  const res = evaluatePortfolioShock(positions, { AAA: 200 }, 0.045, {
    globalSpotShockPct: -25,
    parallelIvShiftVolPts: 10,
    skewTiltVolPts: 0,
    rateShiftBps: 0,
    horizonDays: 5,
    spotVolCoupling: true,
    spotVolKappa: 0.5,
  });

  assert.ok(Number.isFinite(res.fullPnL));
  assert.ok(Number.isFinite(res.taylorPnL));
  // Large gap shock produces measurable nonlinear convexity residual on option leg
  const optRow = res.positions.find((p) => p.kind === 'OPTION')!;
  assert.ok(Math.abs(optRow.convexityResidual) > 10, `expected non-zero convexity residual, got ${optRow.convexityResidual}`);
  assert.ok(optRow.effectiveIvShiftVolPts > 10, 'spot-vol coupling should raise IV on down move');
});

test('stress: Jacobi PSD repair fixes non-PSD correlation override and Euler CES sums to ES', () => {
  const bad = [
    [1, 0.9, 0.9],
    [0.9, 1, -0.9],
    [0.9, -0.9, 1],
  ];
  const { repaired, wasRepaired, minEigenBefore } = repairPSDCorrelation(bad);
  assert.ok(wasRepaired && minEigenBefore < 0, 'non-PSD matrix must trigger repair');
  assert.equal(repaired[0][0], 1);
  assert.equal(repaired[1][1], 1);
  assert.equal(repaired[2][2], 1);

  const shrunk = shrinkCorrelationMatrix([[1, 0.2], [0.2, 1]], 0.5);
  assert.ok(Math.abs(shrunk[0][1] - 0.6) < 1e-9);

  const api = makeMockStressData();
  const positions: PortfolioPosition[] = [
    { id: 'p1', kind: 'EQUITY', symbol: 'AAA', side: 'LONG', quantity: 50, entryPrice: 200, currentPrice: 200 },
    { id: 'p2', kind: 'EQUITY', symbol: 'BBB', side: 'LONG', quantity: 100, entryPrice: 100, currentPrice: 100 },
  ];
  const corrRes = computeCorrelationRiskAnalysis(positions, api.spots, api.riskFreeRate, api.lookbackReturns, null, {
    lambda: 0.8,
    useStressRegimeSwap: false,
  });

  const sumBaseCES = corrRes.eulerRows.reduce((s, r) => s + r.baseCES, 0);
  const sumStressCES = corrRes.eulerRows.reduce((s, r) => s + r.stressedCES, 0);
  assert.ok(Math.abs(sumBaseCES - corrRes.baseEs99) < 1e-2, 'baseline Euler CES must sum to portfolio ES99');
  assert.ok(Math.abs(sumStressCES - corrRes.stressedEs99) < 1e-2, 'stressed Euler CES must sum to portfolio ES99');
  assert.ok(corrRes.stressedDivRatio <= corrRes.baseDivRatio + 1e-6, 'diversification ratio should collapse as lambda -> 1');
});

test('stress: crisis replay gracefully backfills missing symbols with OLS beta', () => {
  const api = makeMockStressData();
  const positions: PortfolioPosition[] = [
    { id: 'p1', kind: 'EQUITY', symbol: 'AAA', side: 'LONG', quantity: 50, entryPrice: 200, currentPrice: 200 },
    { id: 'p2', kind: 'EQUITY', symbol: 'BBB', side: 'LONG', quantity: 100, entryPrice: 100, currentPrice: 100 },
  ];
  const replay = runHistoricalCrisisReplay(positions, api, { vixBeta: 0.85, mode: 'rolling' });
  assert.equal(replay.dates.length, 21);
  assert.ok(replay.maxDrawdownPct < 0);
  const bbb = replay.attributions.find((a) => a.symbol === 'BBB')!;
  assert.equal(bbb.provenance, 'PROXY BACKFILLED');
  assert.ok(Number.isFinite(bbb.betaUsed));
});

test('bootstrap: stationary block bootstrap & FHS Euler CES sum cleanly to ES99', async () => {
  const api = makeMockStressData();
  const positions: PortfolioPosition[] = [
    { id: 'p1', kind: 'EQUITY', symbol: 'AAA', side: 'LONG', quantity: 50, entryPrice: 200, currentPrice: 200 },
    { id: 'p2', kind: 'EQUITY', symbol: 'BBB', side: 'LONG', quantity: 50, entryPrice: 100, currentPrice: 100 },
  ];
  const res = await runStationaryBlockBootstrap(positions, api, {
    paths: 1000,
    horizonDays: 21,
    expectedBlockLength: 10,
    mode: 'fhs',
    stressOversampleMult: 1,
    lossThresholdPct: 5,
    vixBeta: 0.85,
    seed: 42,
  });
  assert.ok(res !== null);
  assert.equal(res!.pathsCompleted, 1000);
  assert.ok(res!.es99 >= res!.var99 - 1e-3, 'ES99 must be >= VaR99');
  const sumCES = res!.positionCES.reduce((s, r) => s + r.ces99, 0);
  assert.ok(Math.abs(sumCES - res!.es99) < 1e-1, `Euler CES sum ${sumCES} should match ES99 ${res!.es99}`);
});
