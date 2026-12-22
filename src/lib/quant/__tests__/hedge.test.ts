import { describe, expect, it } from 'vitest';
import {
  buildHedgePresetLegs,
  runHedgeMonteCarloSync,
  runHistoricalHedgeReplay,
  simulateHedgePath,
} from '../hedge';
import { blackScholesGreeks } from '../options';
import { createMulberry32, makeBarsFromCloses } from './test-utils';

describe('Dynamic Delta-Hedging & Gamma Scalping Engine (hedge.ts)', () => {
  it('enforces exact step-by-step and cumulative accounting conservation across all 4 rules', () => {
    const spots = [100, 102.5, 99.0, 104.2, 101.8, 106.0, 103.5, 98.2, 100.5, 102.1, 101.0];
    const labels = spots.map((_, i) => `2025-01-${String(i + 2).padStart(2, '0')}`);
    const s0 = spots[0];
    const legs = buildHedgePresetLegs('long_atm_straddle', s0, 10, 0.04, 0.25, 0.01);

    const run = simulateHedgePath(spots, labels, {
      s0,
      horizonDays: 10,
      r: 0.04,
      q: 0.01,
      entryIv: 0.25,
      realizedVol: 0.25,
      legs,
      slippageBps: 5,
      fixedStepBars: 1,
      deltaBandThreshold: 0.1,
      riskAversionGamma: 1.0,
      ivPathMode: 'spot_vol_coupling',
      spotVolBeta: -0.6,
    });

    for (const ruleId of ['fixed', 'delta_band', 'whalley_wilmott', 'unhedged'] as const) {
      const rule = run.rules[ruleId];
      // Cumulative conservation: Net P&L === Option MTM + Stock Trading + Carry - Costs
      const expectedTotal =
        rule.totalOptionMtmPnL +
        rule.totalStockTradingPnL +
        rule.totalFinancingCarry -
        rule.totalTransactionCost;
      expect(Math.abs(rule.totalNetPnL - expectedTotal)).toBeLessThan(1e-6);

      // Step-by-step conservation + Greek attribution conservation
      for (const s of rule.steps) {
        const stepDiff =
          s.stepNetPnL - (s.optionMtmPnL + s.stockTradingPnL + s.financingCarry - s.transactionCost);
        expect(Math.abs(stepDiff)).toBeLessThan(1e-6);

        const attrTotal =
          s.gammaCapture + s.thetaCarry + s.vegaVannaPnL + s.financingCarry - s.transactionCost + s.residualPnL;
        expect(Math.abs(s.stepNetPnL - attrTotal)).toBeLessThan(1e-6);
      }
    }
  });

  it('recovers theoretical Black-Scholes Gamma-Theta edge under 300-path GBM Monte Carlo', () => {
    const s0 = 100;
    const horizonDays = 30;
    const entryIv = 0.25;
    const r = 0.0;
    const q = 0.0;

    // 1. Fair pricing: realizedVol === entryIv => mean hedged P&L ~ 0 (small fraction of option premium)
    const fairLegs = buildHedgePresetLegs('long_atm_straddle', s0, horizonDays, r, entryIv, q);
    const straddleValue0 = fairLegs.reduce((acc, l) => acc + l.entryPrice * 100, 0);

    const mcFair = runHedgeMonteCarloSync(
      {
        s0,
        horizonDays,
        r,
        q,
        entryIv,
        realizedVol: 0.25,
        legs: fairLegs,
        slippageBps: 0,
        fixedStepBars: 1,
        deltaBandThreshold: 0.1,
        riskAversionGamma: 1.0,
        ivPathMode: 'constant',
        spotVolBeta: 0,
        dynamics: 'gbm',
        numPaths: 300,
      },
      createMulberry32(101),
    );

    expect(Math.abs(mcFair.rules.fixed.meanPnL)).toBeLessThan(0.12 * straddleValue0);
    // Daily hedging dramatically reduces hedging error variance vs unhedged
    expect(mcFair.rules.fixed.stdDevPnL).toBeLessThan(0.35 * mcFair.rules.unhedged.stdDevPnL);

    // 2. Realized Vol (0.38) > Entry IV (0.20) on long ATM straddle => positive mean Gamma scalp profit
    const cheapLegs = buildHedgePresetLegs('long_atm_straddle', s0, horizonDays, r, 0.20, q);
    const mcEdge = runHedgeMonteCarloSync(
      {
        s0,
        horizonDays,
        r,
        q,
        entryIv: 0.20,
        realizedVol: 0.38,
        legs: cheapLegs,
        slippageBps: 0,
        fixedStepBars: 1,
        deltaBandThreshold: 0.1,
        riskAversionGamma: 1.0,
        ivPathMode: 'constant',
        spotVolBeta: 0,
        dynamics: 'gbm',
        numPaths: 300,
      },
      createMulberry32(202),
    );

    expect(mcEdge.rules.fixed.meanPnL).toBeGreaterThan(250);
    expect(mcEdge.rules.fixed.meanGammaThetaRatio).toBeGreaterThan(1.5);
  });

  it('Whalley-Wilmott generates fewer trades & lower turnover than daily Fixed 1-Bar under slippage, and slippage reduces P&L monotonically', () => {
    const s0 = 150;
    const horizonDays = 30;
    const legs = buildHedgePresetLegs('long_atm_straddle', s0, horizonDays, 0.04, 0.25, 0);

    const runWithBps = (slippageBps: number) =>
      runHedgeMonteCarloSync(
        {
          s0,
          horizonDays,
          r: 0.04,
          q: 0,
          entryIv: 0.25,
          realizedVol: 0.28,
          legs,
          slippageBps,
          fixedStepBars: 1,
          deltaBandThreshold: 0.15,
          riskAversionGamma: 0.5,
          ivPathMode: 'constant',
          spotVolBeta: 0,
          dynamics: 'gbm',
          numPaths: 150,
        },
        createMulberry32(777),
      );

    const r0 = runWithBps(0);
    const r5 = runWithBps(5);
    const r25 = runWithBps(25);

    expect(r0.rules.fixed.meanPnL).toBeGreaterThan(r5.rules.fixed.meanPnL);
    expect(r5.rules.fixed.meanPnL).toBeGreaterThan(r25.rules.fixed.meanPnL);
    expect(r25.rules.whalley_wilmott.meanRebalances).toBeLessThan(r25.rules.fixed.meanRebalances);
    expect(r25.rules.whalley_wilmott.meanTurnoverNotional).toBeLessThan(r25.rules.fixed.meanTurnoverNotional);
  });

  it('handles edge cases cleanly: flat spot path decays by Theta, zero-vol clamping, and tau=0 intrinsic settlement', () => {
    const flatSpots = Array.from({ length: 22 }, () => 100);
    const bars = makeBarsFromCloses(flatSpots);
    const legs = buildHedgePresetLegs('long_atm_straddle', 100, 21, 0, 0.25, 0);
    const initialOptionVal = 2 * blackScholesGreeks('call', 100, 100, 21 / 252, 0, 0.25, 0).price * 100;

    const replay = runHistoricalHedgeReplay(bars, {
      horizonDays: 21,
      r: 0,
      q: 0,
      entryIv: 0.25,
      realizedVol: 0.25,
      legs,
      slippageBps: 5,
      fixedStepBars: 1,
      deltaBandThreshold: 0.1,
      riskAversionGamma: 1.0,
      ivPathMode: 'constant',
      spotVolBeta: 0,
    });

    // At tau = 0 on flat spot S_T = K = 100, ATM straddle expires worthless => P&L = -initialOptionVal
    const fixed = replay.rules.fixed;
    expect(fixed.totalGammaCapture).toBe(0);
    expect(fixed.steps.at(-1)?.tauYears).toBe(0);
    expect(fixed.steps.at(-1)?.optionValue).toBeCloseTo(0, 6);
    expect(fixed.totalOptionMtmPnL).toBeCloseTo(-initialOptionVal, 2);

    // Zero / near-zero IV never produces NaN
    const nearZeroLegs = buildHedgePresetLegs('long_atm_call', 100, 10, 0.02, 0.001, 0);
    const zeroVolRun = simulateHedgePath([100, 101, 99, 103], ['D0', 'D1', 'D2', 'D3'], {
      s0: 100,
      horizonDays: 3,
      r: 0.02,
      q: 0,
      entryIv: 0.001,
      realizedVol: 0.001,
      legs: nearZeroLegs,
      slippageBps: 5,
      fixedStepBars: 1,
      deltaBandThreshold: 0.1,
      riskAversionGamma: 1.0,
      ivPathMode: 'ewma_tracking',
      spotVolBeta: 0,
    });
    expect(Number.isFinite(zeroVolRun.rules.fixed.totalNetPnL)).toBe(true);
    expect(Number.isFinite(zeroVolRun.rules.whalley_wilmott.totalNetPnL)).toBe(true);
  });
});
