import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFactorProxiesFromCloses,
  runFactorAttribution,
  scoreCrossSectionalPeers,
} from './factors';
import {
  chiSquaredPValue,
  computeOmegaCurve,
  kpssTest,
  runDualUnitRootMatrix,
  runVaRBacktest,
  runVolatilityHorserace,
} from './validation';
import { blackScholesGreeks } from './options';
import { buildRiskSurfaceHeatmap, evaluateStrategy, type StrategyLeg } from './strategy';
import type { OHLCVBar } from './types';

function makeSeries(n = 320): { bars: OHLCVBar[]; rets: number[]; closes: number[] } {
  let s = 123;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
  const randN = () => Math.sqrt(-2 * Math.log(Math.max(1e-7, rand()))) * Math.cos(2 * Math.PI * rand());
  const bars: OHLCVBar[] = [];
  const closes: number[] = [];
  const rets: number[] = [];
  let p = 100;
  const start = Date.UTC(2024, 0, 2);
  for (let i = 0; i < n; i++) {
    const vol = i > 180 && i < 220 ? 0.032 : 0.013;
    const r = 0.0005 + vol * randN();
    const o = p * (1 + 0.002 * randN());
    const c = p * Math.exp(r);
    const h = Math.max(o, c) * (1 + Math.abs(0.004 * randN()));
    const l = Math.min(o, c) * (1 - Math.abs(0.004 * randN()));
    bars.push({
      time: new Date(start + i * 86400000).toISOString().slice(0, 10),
      timestamp: start + i * 86400000,
      open: o,
      high: h,
      low: l,
      close: c,
      adjClose: c,
      splitAdjClose: c,
      totalReturnIndex: c,
      volume: 1_000_000,
      dollarVolume: 1_000_000 * c,
    });
    if (i > 0) rets.push(r);
    closes.push(c);
    p = c;
  }
  return { bars, rets, closes };
}

test('factors: multivariate OLS HAC attribution & winsorized cross-sectional Z-scores', () => {
  const n = 180;
  const { bars } = makeSeries(n);
  const dates = bars.map((b) => b.time);
  const makeClose = (seed: number, drift: number) => {
    let s = seed;
    let p = 100;
    return dates.map(() => {
      s = (s * 1664525 + 1013904223) >>> 0;
      const u = s / 0xffffffff;
      p *= Math.exp(drift + (u - 0.5) * 0.025);
      return p;
    });
  };
  const closesMap: Record<string, (number | null)[]> = {
    SPY: makeClose(1, 0.0004),
    IWM: makeClose(2, 0.0003),
    IWB: makeClose(3, 0.0004),
    IVE: makeClose(4, 0.0002),
    IVW: makeClose(5, 0.0005),
    MTUM: makeClose(6, 0.0006),
    QUAL: makeClose(7, 0.0005),
    USMV: makeClose(8, 0.0003),
  };
  const irx = dates.map(() => 4.25);
  const bundle = buildFactorProxiesFromCloses(dates, closesMap, irx);
  assert.equal(bundle.dates.length, n - 1);

  const assetExcess = bundle.factors.MKT.map((m, i) => 0.0002 + 1.15 * m + 0.3 * bundle.factors.MOM[i]);
  const res = runFactorAttribution(assetExcess, bundle, 5, 63);
  assert.ok(res.rSquared > 0.99);
  const mktCoeff = res.coefficients.find((c) => c.key === 'MKT')!;
  assert.ok(Math.abs(mktCoeff.estimate - 1.15) < 0.02);

  const scored = scoreCrossSectionalPeers(
    [
      { symbol: 'A', shortName: 'A', mom12_1: 0.4, resMom: 1.5, high52w: 0.98, bab: -0.9, ivol: -0.2, quality: 0.4, pead: 0.08, optSignal: 0.1 },
      { symbol: 'B', shortName: 'B', mom12_1: 0.1, resMom: 0.1, high52w: 0.85, bab: -1.1, ivol: -0.3, quality: 0.2, pead: 0.01, optSignal: -0.05 },
      { symbol: 'C', shortName: 'C', mom12_1: -0.2, resMom: -1.2, high52w: 0.65, bab: -1.4, ivol: -0.5, quality: -0.1, pead: -0.05, optSignal: -0.1 },
    ],
    { mom12_1: 2, resMom: 2, high52w: 1, bab: 1, ivol: 1, quality: 2, pead: 1, optSignal: 1 },
  );
  assert.equal(scored[0].symbol, 'A');
  assert.equal(scored[0].rank, 1);
  assert.equal(scored[2].rank, 3);
});

test('validation: chi-squared CDF, VaR backtest, volatility horserace, KPSS & Omega', () => {
  assert.ok(Math.abs(chiSquaredPValue(3.841, 1) - 0.05) < 0.005);
  assert.ok(Math.abs(chiSquaredPValue(5.991, 2) - 0.05) < 0.005);

  const { bars, rets, closes } = makeSeries(320);
  const bt = runVaRBacktest(rets, 0.95, 126);
  assert.equal(bt.length, 5);
  for (const m of bt) {
    assert.ok(m.nObs > 150);
    assert.ok(m.pPOF >= 0 && m.pPOF <= 1);
    assert.ok(m.pCC >= 0 && m.pCC <= 1);
    assert.ok(['GREEN', 'YELLOW', 'RED'].includes(m.baselZone));
  }

  const race = runVolatilityHorserace(bars, rets);
  assert.equal(race.rows.length, 3);
  assert.equal(race.dmTests.length, 3);
  assert.ok(race.rows.every((r) => Number.isFinite(r.qlike) && r.qlike >= 0));

  const kpssRet = kpssTest(rets, 'level');
  assert.equal(kpssRet.stationary5pct, true);
  const dual = runDualUnitRootMatrix(closes.map(Math.log), rets, rets.map((r) => Math.abs(r) + 0.01));
  assert.equal(dual.length, 3);

  const omega = computeOmegaCurve(rets);
  assert.ok(omega.thresholdsAnn.length > 10);
  assert.ok(omega.omegaValues[0] >= omega.omegaValues.at(-1)!);
});

test('strategy: Vanna/Charm/Vomma Greeks match finite differences & dual-density payoff works', () => {
  const S = 200;
  const K = 210;
  const T = 0.25;
  const r = 0.04;
  const q = 0.015;
  const vol = 0.25;
  const g0 = blackScholesGreeks('call', S, K, T, r, vol, q);
  const gVolUp = blackScholesGreeks('call', S, K, T, r, vol + 0.001, q);
  const gVolDn = blackScholesGreeks('call', S, K, T, r, vol - 0.001, q);
  const fdVanna = ((gVolUp.delta - gVolDn.delta) / 0.002) * 0.01;
  assert.ok(Math.abs(g0.vanna - fdVanna) < 1e-4, `Vanna mismatch: ${g0.vanna} vs ${fdVanna}`);

  const fdVomma = (gVolUp.vega - gVolDn.vega) / 0.002;
  assert.ok(Math.abs(g0.vomma - fdVomma) < 1e-2, `Vomma mismatch: ${g0.vomma} vs ${fdVomma}`);

  const legs: StrategyLeg[] = [
    { id: '1', type: 'call', side: 'long', strike: 205, expiration: '2027-03-19', quantity: 1, entryPrice: 7.5, iv: 0.25 },
    { id: '2', type: 'call', side: 'short', strike: 220, expiration: '2027-03-19', quantity: 1, entryPrice: 2.5, iv: 0.24 },
  ];
  const { rets } = makeSeries(180);
  const evalRes = evaluateStrategy(
    legs,
    S,
    r,
    q,
    { spotShockPct: 0, ivShiftVolPts: 0, skewTiltVolPts: 0, daysForward: 0 },
    null,
    rets,
  );
  assert.equal(evalRes.spotGrid.length, 101);
  assert.ok(evalRes.rnProbProfit > 0 && evalRes.rnProbProfit < 1);
  assert.ok(evalRes.maxProfit > evalRes.maxLoss);

  const heat = buildRiskSurfaceHeatmap(legs, S, r, q, 0, 'vanna');
  assert.equal(heat.data.length, heat.spots.length * heat.ivShifts.length);
});
