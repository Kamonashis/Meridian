import { describe, expect, it } from 'vitest';
import { blackScholesGreeks, timeToExpiryYears } from '../options';
import { buildPresetLegs, buildRiskSurfaceHeatmap, evaluateStrategy, type StrategyLeg, type StrategyScenario } from '../strategy';

describe('strategy.ts — Synthetic Forward Payoff, Greeks & Risk Surface', () => {
  it('Long Call + Short Put at identical strike/expiry replicates a synthetic forward payoff and Greeks', () => {
    const S = 100;
    const K = 100;
    const r = 0.05;
    const q = 0.02;
    const sigma = 0.25;
    const expiration = '2027-12-17';
    const T = timeToExpiryYears(expiration);
    const callPx = blackScholesGreeks('call', S, K, T, r, sigma, q).price;
    const putPx = blackScholesGreeks('put', S, K, T, r, sigma, q).price;

    const legs: StrategyLeg[] = [
      { id: 'c1', type: 'call', side: 'long', strike: K, expiration, quantity: 1, entryPrice: callPx, iv: sigma },
      { id: 'p1', type: 'put', side: 'short', strike: K, expiration, quantity: 1, entryPrice: putPx, iv: sigma },
    ];
    const scen: StrategyScenario = {
      spotShockPct: 0,
      ivShiftVolPts: 0,
      skewTiltVolPts: 0,
      daysForward: 0,
    };

    const bundle = evaluateStrategy(legs, S, r, q, scen, null, []);
    // Expiry payoff must be strictly linear in spot with slope = 100 ($ per $1 spot move)
    const firstIdx = 5;
    const midIdx = 50;
    const lastIdx = 95;
    const slope1 = (bundle.expiryPnL[midIdx] - bundle.expiryPnL[firstIdx]) / (bundle.spotGrid[midIdx] - bundle.spotGrid[firstIdx]);
    const slope2 = (bundle.expiryPnL[lastIdx] - bundle.expiryPnL[midIdx]) / (bundle.spotGrid[lastIdx] - bundle.spotGrid[midIdx]);
    expect(slope1).toBeCloseTo(100, 4);
    expect(slope2).toBeCloseTo(100, 4);

    // Net Delta ≈ 100 * e^(-qT), Net Gamma ≈ 0, Net Vega ≈ 0
    const expectedDelta = 100 * Math.exp(-q * T);
    expect(bundle.greeks.delta).toBeCloseTo(expectedDelta, 2);
    expect(Math.abs(bundle.greeks.dollarGamma)).toBeLessThan(1e-6);
    expect(Math.abs(bundle.greeks.vega)).toBeLessThan(1e-6);
    expect(Math.abs(bundle.greeks.vomma)).toBeLessThan(1e-6);
  });

  it('evaluates preset multi-leg strategies and 2D risk surface heatmaps without NaN/Infinity', () => {
    const expiration = '2027-06-18';
    const farExpiration = '2027-09-17';
    const S = 100;
    const T = timeToExpiryYears(expiration);
    const strikes = [75, 80, 85, 90, 95, 100, 105, 110, 115, 120, 125];
    const mkChain = (type: 'call' | 'put') =>
      strikes.map((k) => {
        const px = blackScholesGreeks(type, S, k, T, 0.04, 0.25, 0.01).price;
        return {
          contractSymbol: `${type}_${k}`,
          strike: k,
          expiration,
          lastPrice: px,
          bid: px * 0.99,
          ask: px * 1.01,
          mid: px,
          volume: 100,
          openInterest: 500,
          impliedVolatility: 0.25,
          inTheMoney: type === 'call' ? S > k : S < k,
        };
      });

    const legs = buildPresetLegs('iron_condor', mkChain('call'), mkChain('put'), expiration, farExpiration, S, 0.04, 0.01);
    expect(legs.length).toBe(4);
    const scen: StrategyScenario = { spotShockPct: -5, ivShiftVolPts: 3, skewTiltVolPts: 1, daysForward: 10 };
    const bundle = evaluateStrategy(legs, S, 0.04, 0.01, scen, null, []);
    expect(bundle.expiryPnL.every((v) => Number.isFinite(v))).toBe(true);
    expect(bundle.theoPnL.every((v) => Number.isFinite(v))).toBe(true);
    expect(bundle.maxLoss).toBeLessThan(0);

    const hm = buildRiskSurfaceHeatmap(legs, S, 0.04, 0.01, scen.daysForward, 'pnl');
    expect(hm.data.length).toBeGreaterThan(0);
    expect(hm.data.every(([, , v]) => Number.isFinite(v))).toBe(true);
  });
});
