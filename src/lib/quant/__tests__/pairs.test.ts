import { describe, expect, it } from 'vitest';
import {
  alignPairSeries,
  computeHurstExponent,
  computeHurstFromIncrements,
  computeRecursiveCusum,
  computeRollingOlsHedgeRatio,
  computeVarianceRatio,
  detectStructuralBreaks,
  fitOrnsteinUhlenbeckHalfLife,
  runEngleGrangerTest,
  runJohansenTest,
  runKalmanPairFilter,
  runPairsBacktest,
} from '../pairs';
import { createRandn, makeBarsFromCloses } from './test-utils';

describe('Cointegration, Kalman Filter, Hurst & Structural Breaks Engine (pairs.ts)', () => {
  it('identifies cointegrated synthetic pair vs rejects two independent random walks', () => {
    const randn = createRandn(42);
    const n = 500;
    const x: number[] = [Math.log(100)];
    const yCoint: number[] = [];
    const yIndep: number[] = [Math.log(80)];

    let u = 0;
    for (let t = 0; t < n; t++) {
      if (t > 0) {
        x.push(x[t - 1] + 0.015 * randn());
        yIndep.push(yIndep[t - 1] + 0.015 * randn());
      }
      // Stationary AR(1) / OU error u_t = 0.80 u_{t-1} + eps (half-life ~3.1 bars)
      u = 0.80 * u + 0.012 * randn();
      yCoint.push(0.4 + 1.25 * x[t] + u);
    }

    const egCoint = runEngleGrangerTest(yCoint, x, 'bic');
    expect(egCoint.cointegrated5pct).toBe(true);
    expect(egCoint.verdict).toBe('COINTEGRATED');
    expect(egCoint.adfStat).toBeLessThan(egCoint.critical5pct);
    expect(egCoint.beta).toBeGreaterThan(1.15);
    expect(egCoint.beta).toBeLessThan(1.35);

    const johCoint = runJohansenTest(yCoint, x, 1);
    expect(johCoint.cointegrated95).toBe(true);
    expect(johCoint.rank95).toBe(1);
    expect(johCoint.traceStats[0]).toBeGreaterThan(johCoint.traceCrit95[0]);
    expect(johCoint.normalizedBeta).toBeGreaterThan(1.15);
    expect(johCoint.normalizedBeta).toBeLessThan(1.35);

    const ou = fitOrnsteinUhlenbeckHalfLife(egCoint.residuals);
    expect(ou.isMeanReverting).toBe(true);
    expect(ou.halfLifeBars).not.toBeNull();
    expect(ou.halfLifeBars!).toBeGreaterThan(1.5);
    expect(ou.halfLifeBars!).toBeLessThan(6.5);

    // Independent random walks with different seed
    const randn2 = createRandn(99);
    const xRw: number[] = [4.5];
    const yRw: number[] = [4.2];
    for (let t = 1; t < n; t++) {
      xRw.push(xRw[t - 1] + 0.018 * randn2());
      yRw.push(yRw[t - 1] + 0.018 * randn2());
    }
    const egIndep = runEngleGrangerTest(yRw, xRw, 'bic');
    const johIndep = runJohansenTest(yRw, xRw, 1);
    expect(egIndep.cointegrated5pct).toBe(false);
    expect(johIndep.rank95).toBe(0);
  });

  it('tracks regime shift in beta 1.0 -> 2.0 rapidly with SPD Joseph covariance at every bar', () => {
    const randn = createRandn(314);
    const n = 260;
    const x: number[] = [4.5];
    const y: number[] = [];
    const dates: string[] = [];

    for (let t = 0; t < n; t++) {
      if (t > 0) x.push(x[t - 1] + 0.03 * randn());
      const trueBeta = t < 150 ? 1.0 : 2.0;
      const trueAlpha = t < 150 ? 0.5 : -4.0;
      y.push(trueAlpha + trueBeta * x[t] + 0.015 * randn());
      dates.push(`2025-${String(Math.floor(t / 28) + 1).padStart(2, '0')}-${String((t % 28) + 1).padStart(2, '0')}`);
    }

    const kalman = runKalmanPairFilter(dates, y, x, 2e-3);
    expect(kalman.allSpd).toBe(true);
    expect(kalman.minCovarianceEig).toBeGreaterThan(0);

    // Pre-shift near 1.0
    expect(kalman.beta[140]).toBeGreaterThan(0.85);
    expect(kalman.beta[140]).toBeLessThan(1.15);

    // Post-shift settles near 2.0 within 40 bars while 63d rolling OLS still lags behind
    const ols63 = computeRollingOlsHedgeRatio(y, x, 63);
    expect(kalman.beta[190]).toBeGreaterThan(1.8);
    expect(kalman.beta[190]).toBeLessThan(2.2);
    expect(Math.abs(kalman.beta[190] - 2.0)).toBeLessThan(Math.abs((ols63.beta[175] ?? 1.0) - 2.0) + 0.05);
  });

  it('orders Hurst exponent correctly (Mean-Reverting < 0.45, Random Walk ~ 0.50, Trending > 0.55) and Variance Ratio matches', () => {
    const randn = createRandn(2026);
    const n = 700;

    // Mean-reverting OU level series (increments have H < 0.40)
    const mrLevel: number[] = [0];
    for (let t = 1; t < n; t++) {
      mrLevel.push(0.65 * mrLevel[t - 1] + 0.02 * randn());
    }
    const hMr = computeHurstExponent(mrLevel);
    const vrMr = computeVarianceRatio(mrLevel, [2, 5, 10]);

    // Pure Random Walk level series (i.i.d. increments => H ~ 0.50)
    const rwLevel: number[] = [100];
    for (let t = 1; t < n; t++) {
      rwLevel.push(rwLevel[t - 1] + 1.0 * randn());
    }
    const hRw = computeHurstExponent(rwLevel);
    const vrRw = computeVarianceRatio(rwLevel, [2, 5, 10]);

    // Persistent trending increment process AR(1) phi = +0.65
    const trendInc: number[] = [0];
    for (let t = 1; t < n; t++) {
      trendInc.push(0.65 * trendInc[t - 1] + randn());
    }
    const hTrend = computeHurstFromIncrements(trendInc);

    expect(hMr.hurstComposite).toBeLessThan(0.45);
    expect(hMr.regime).toBe('MEAN-REVERTING');
    expect(vrMr.find((r) => r.q === 5)!.vr).toBeLessThan(0.75);
    expect(vrMr.find((r) => r.q === 5)!.zStatRobust).toBeLessThan(-2.5);

    expect(hRw.hurstComposite).toBeGreaterThan(0.42);
    expect(hRw.hurstComposite).toBeLessThan(0.58);
    expect(vrRw.find((r) => r.q === 5)!.vr).toBeGreaterThan(0.75);
    expect(vrRw.find((r) => r.q === 5)!.vr).toBeLessThan(1.25);

    expect(hTrend.hurstComposite).toBeGreaterThan(0.58);
    expect(hTrend.regime).toBe('TRENDING');
  });

  it('localizes structural break within +/-8 bars of t=200 via Sup-F and flags CUSUM 5% breach', () => {
    const randn = createRandn(555);
    const n = 400;
    const x: number[] = [];
    const y: number[] = [];
    const dates: string[] = [];

    for (let t = 0; t < n; t++) {
      const xv = 4.0 + 0.4 * Math.sin(t / 14) + 0.1 * randn();
      x.push(xv);
      const beta = t < 200 ? 0.9 : 1.75;
      const alpha = t < 200 ? 0.4 : -3.0;
      y.push(alpha + beta * xv + 0.04 * randn());
      dates.push(`D${t}`);
    }

    const brk = detectStructuralBreaks(dates, y, x, 3);
    expect(brk.hasBreak5pct).toBe(true);
    expect(brk.breaks.length).toBeGreaterThanOrEqual(1);
    const bestBreak = brk.breaks.reduce((a, b) => (b.fStat > a.fStat ? b : a));
    expect(Math.abs(bestBreak.index - 200)).toBeLessThanOrEqual(8);
    expect(bestBreak.fStat).toBeGreaterThan(brk.critical5pct);

    const cusum = computeRecursiveCusum(dates, y, x);
    // Pure slope rotation around E[x] preserves conditional mean E[y|x_bar], so BDE CUSUMSQ (variance/slope) breaches 5%
    expect(cusum.cusumSqBreached).toBe(true);

    // Mean-shifting structural break (intercept shift) also breaches signed BDE CUSUM at 5%
    const yLevelShift = y.map((v, i) => (i >= 200 ? v + 0.35 : v));
    const cusumLevel = computeRecursiveCusum(dates, yLevelShift, x);
    expect(cusumLevel.cusumBreached).toBe(true);
  });

  it('backtest enforces strict zero-look-ahead: altering future bars never changes past positions or z-scores', () => {
    const randn = createRandn(88);
    const n = 220;
    const closesX: number[] = [100];
    const closesY: number[] = [150];
    for (let t = 1; t < n; t++) {
      const px = closesX[t - 1] * Math.exp(0.015 * randn());
      closesX.push(px);
      const spreadNoise = 0.04 * Math.sin(t / 8) + 0.015 * randn();
      closesY.push(1.5 * px * Math.exp(spreadNoise));
    }

    const barsX = makeBarsFromCloses(closesX);
    const barsY = makeBarsFromCloses(closesY);

    const alignedFull = alignPairSeries(barsY, barsX, 'log');
    const kalmanFull = runKalmanPairFilter(alignedFull.dates, alignedFull.y, alignedFull.x, 1e-4);
    const btFull = runPairsBacktest(alignedFull, 'log', 'kalman', kalmanFull.zScore, kalmanFull.beta, {
      entryZ: 1.5,
      exitZ: 0.25,
      stopZ: 4.0,
      costBps: 5,
    });

    // Mutate bars after t = 120 dramatically and re-run
    const closesYShocked = closesY.map((v, i) => (i > 120 ? v * 2.5 : v));
    const barsYShocked = makeBarsFromCloses(closesYShocked);
    const alignedShocked = alignPairSeries(barsYShocked, barsX, 'log');
    const kalmanShocked = runKalmanPairFilter(alignedShocked.dates, alignedShocked.y, alignedShocked.x, 1e-4);
    const btShocked = runPairsBacktest(
      alignedShocked,
      'log',
      'kalman',
      kalmanShocked.zScore,
      kalmanShocked.beta,
      { entryZ: 1.5, exitZ: 0.25, stopZ: 4.0, costBps: 5 },
    );

    for (let t = 0; t <= 120; t++) {
      expect(kalmanFull.zScore[t]).toBeCloseTo(kalmanShocked.zScore[t], 12);
      expect(btFull.positions[t]).toBe(btShocked.positions[t]);
      expect(btFull.stepReturns[t]).toBeCloseTo(btShocked.stepReturns[t], 12);
    }
  });
});
