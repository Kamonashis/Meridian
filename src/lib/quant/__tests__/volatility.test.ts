import { describe, expect, it } from 'vitest';
import {
  classifyVolatilityRegimes,
  closeToCloseVol,
  computeDrawdowns,
  computeEWMA,
  fitGarch11,
  fitHarRV,
  garmanKlassVol,
  parkinsonVol,
  yangZhangVol,
} from '../volatility';
import { computeMarkovTransitions } from '@/src/stores/quant-store';
import { makeBarsFromCloses, makeGbmBars, simulateGarch11 } from './test-utils';

describe('volatility.ts — Range Estimators, GARCH(1,1), HAR-RV, Drawdowns & Regimes', () => {
  it('Close-to-Close, Parkinson, Garman-Klass & Yang-Zhang converge to true sigma=0.25 on GBM OHLC bars', () => {
    const trueSigma = 0.25;
    const bars = makeGbmBars(1500, trueSigma, 909, 100, 48, 0.15);
    const closes = bars.map((b) => b.close);

    const avgValid = (arr: (number | null)[]) => {
      const v = arr.filter((x): x is number => x !== null && Number.isFinite(x));
      return v.reduce((a, b) => a + b, 0) / v.length;
    };

    const c2c = avgValid(closeToCloseVol(closes, 63));
    const pk = avgValid(parkinsonVol(bars, 63));
    const gk = avgValid(garmanKlassVol(bars, 63));
    const yz = avgValid(yangZhangVol(bars, 63));

    expect(c2c).toBeGreaterThan(0.20);
    expect(c2c).toBeLessThan(0.30);
    expect(pk).toBeGreaterThan(0.18);
    expect(pk).toBeLessThan(0.28);
    expect(gk).toBeGreaterThan(0.18);
    expect(gk).toBeLessThan(0.28);
    expect(yz).toBeGreaterThan(0.21);
    expect(yz).toBeLessThan(0.29);

    // Zero crashes when high <= low
    const badBars = bars.slice(0, 40).map((b) => ({ ...b, high: b.low - 1 }));
    expect(() => parkinsonVol(badBars, 10)).not.toThrow();
    expect(() => garmanKlassVol(badBars, 10)).not.toThrow();
    expect(() => yangZhangVol(badBars, 10)).not.toThrow();
  });

  it('QMLE GARCH(1,1) recovers persistence ~0.96 and unconditional volatility from synthetic N=2000 series', () => {
    const omega = 1e-5;
    const alpha = 0.08;
    const beta = 0.88;
    const truePersistence = alpha + beta; // 0.96
    const trueUncondVol = Math.sqrt((252 * omega) / (1 - truePersistence)); // ~0.251

    const { returns } = simulateGarch11(2000, omega, alpha, beta, 2025);
    const fit = fitGarch11(returns, 252);

    expect(fit.omega).toBeGreaterThan(0);
    expect(fit.alpha).toBeGreaterThan(0);
    expect(fit.beta).toBeGreaterThan(0);
    expect(fit.persistence).toBeLessThan(1.0);
    expect(Math.abs(fit.persistence - truePersistence)).toBeLessThan(0.06);
    expect(Math.abs(fit.unconditionalVol - trueUncondVol)).toBeLessThan(0.06);

    const ewma = computeEWMA(returns, 0.94, false);
    expect(ewma.series.filter((x) => x !== null).length).toBeGreaterThan(1900);
  });

  it('HAR-RV produces non-negative forecasts with meaningful positive R² on persistent vol', () => {
    const { returns, variances } = simulateGarch11(1000, 1.5e-5, 0.14, 0.82, 3141);
    const closes = [100];
    for (const r of returns) closes.push(closes[closes.length - 1] * Math.exp(r));
    const bars = makeBarsFromCloses(closes).map((b, i) => {
      const sig = Math.sqrt(variances[Math.min(variances.length - 1, i)] ?? 1e-4);
      const spread = b.close * sig * 0.9;
      return { ...b, high: b.close + spread, low: Math.max(0.01, b.close - spread) };
    });

    const har = fitHarRV(bars, 252);
    expect(har.forecastNextDay).not.toBeNull();
    expect(har.forecastNextDay!).toBeGreaterThan(0);
    expect(har.rSquared).toBeGreaterThan(0.1);
  });

  it('computes exact -50% max drawdown on [100, 120, 90, 60, 90, 120, 130] and stochastic Markov rows summing to 1.0', () => {
    const prices = [100, 120, 90, 60, 90, 120, 130];
    const bars = makeBarsFromCloses(prices);
    const dd = computeDrawdowns(bars, prices, 3);

    expect(dd.maxDrawdown).toBeCloseTo(-0.5, 10);
    expect(dd.episodes[0].peakPrice).toBe(120);
    expect(dd.episodes[0].troughPrice).toBe(60);
    expect(dd.episodes[0].depth).toBeCloseTo(-0.5, 10);
    expect(dd.episodes[0].peakDate).toBe(bars[1].time);
    expect(dd.episodes[0].troughDate).toBe(bars[3].time);
    expect(dd.episodes[0].recoveryDate).toBe(bars[5].time);
    expect(dd.episodes[0].recovered).toBe(true);

    const gbm = makeGbmBars(500, 0.25, 4242);
    const rv = yangZhangVol(gbm, 21);
    const reg = classifyVolatilityRegimes(rv);
    expect(reg.numStates).toBe(4);
    for (const s of reg.regimes) {
      if (s !== null) expect([0, 1, 2, 3]).toContain(s);
    }

    const markov = computeMarkovTransitions(reg.regimes);
    expect(markov.numStates).toBe(4);
    for (let r = 0; r < 4; r++) {
      const rowTotal = markov.counts[r].reduce((a, b) => a + b, 0);
      if (rowTotal > 0) {
        const pSum = markov.probs[r].reduce((a, b) => a + b, 0);
        expect(pSum).toBeCloseTo(1.0, 9);
      }
    }
  });
});
