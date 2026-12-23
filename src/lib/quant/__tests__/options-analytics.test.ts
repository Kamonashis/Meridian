import { describe, expect, it } from 'vitest';
import type { OptionContract, OptionsResponse } from '../types';
import { computeMaxPain, computeOptionsLevels } from '../options-levels';
import { buildEnrichedOptionsChain, filterAndSortChain } from '../options-chain';
import { buildPresetLegs, evaluateStrategyPayoff } from '../strategy-builder';
import { buildGEXHeatmapMatrix } from '../gex-heatmap';

function makeContract(overrides: Partial<OptionContract> & { strike: number; contractSymbol: string }): OptionContract {
  return {
    expiration: '2027-01-15',
    lastPrice: 5,
    bid: 4.9,
    ask: 5.1,
    mid: 5,
    volume: 120,
    openInterest: 1000,
    impliedVolatility: 0.28,
    inTheMoney: false,
    ...overrides,
  };
}

function makeChain(): { calls: OptionContract[]; puts: OptionContract[] } {
  const strikes = [90, 95, 100, 105, 110];
  const calls = strikes.map((k, i) =>
    makeContract({
      contractSymbol: `TST_C_${k}`,
      strike: k,
      bid: Math.max(0.2, 100 - k + 4 - i * 0.4),
      ask: Math.max(0.4, 100 - k + 4.4 - i * 0.4),
      mid: Math.max(0.3, 100 - k + 4.2 - i * 0.4),
      openInterest: k === 105 ? 5000 : 1200,
      volume: k === 100 ? 900 : 150,
      impliedVolatility: 0.25 + Math.abs(k - 100) * 0.005,
      inTheMoney: k < 100,
    }),
  );
  const puts = strikes.map((k, i) =>
    makeContract({
      contractSymbol: `TST_P_${k}`,
      strike: k,
      bid: Math.max(0.2, k - 100 + 3.8 + i * 0.2),
      ask: Math.max(0.4, k - 100 + 4.2 + i * 0.2),
      mid: Math.max(0.3, k - 100 + 4.0 + i * 0.2),
      openInterest: k === 95 ? 5200 : 1100,
      volume: k === 100 ? 850 : 140,
      impliedVolatility: 0.27 + Math.abs(k - 100) * 0.007,
      inTheMoney: k > 100,
    }),
  );
  return { calls, puts };
}

describe('options-levels (Max Pain & Expected Move)', () => {
  it('computes exact Max Pain strike minimizing aggregate OI payout', () => {
    const { calls, puts } = makeChain();
    const mp = computeMaxPain(calls, puts);
    expect(mp).toBe(100);
    expect(computeMaxPain([], [])).toBeNull();
  });

  it('computes Expected Move from ATM straddle and falls back to IV', () => {
    const { calls, puts } = makeChain();
    const res = computeOptionsLevels(calls, puts, 100, 30 / 365, 0.04, 0);
    expect(res.method).toBe('straddle');
    expect(res.straddleStrike).toBe(100);
    expect(res.expectedMove).toBeCloseTo((res.straddlePrice ?? 0) * 0.85, 6);
    expect(res.expectedMoveUpper).toBeCloseTo(100 + (res.expectedMove ?? 0), 6);
    expect(res.expectedMoveLower).toBeCloseTo(100 - (res.expectedMove ?? 0), 6);

    // Strip quotes to force IV fallback
    const noQuotesC = calls.map((c) => ({ ...c, bid: 0, ask: 0, mid: 0, lastPrice: 0 }));
    const noQuotesP = puts.map((p) => ({ ...p, bid: 0, ask: 0, mid: 0, lastPrice: 0 }));
    const fb = computeOptionsLevels(noQuotesC, noQuotesP, 100, 30 / 365, 0.04, 0);
    expect(fb.method).toBe('iv');
    expect(fb.expectedMove).toBeGreaterThan(0);
  });
});

describe('options-chain enrichment, filtering & sorting', () => {
  it('joins strikes with Black-Scholes Greeks, ATM/Wall/MaxPain tags, and sorts cleanly', () => {
    const { calls, puts } = makeChain();
    const rows = buildEnrichedOptionsChain(calls, puts, 100, 30 / 365, 0.04, 0, 100);
    expect(rows.length).toBe(5);
    const atm = rows.find((r) => r.isATM);
    expect(atm?.strike).toBe(100);
    expect(atm?.isMaxPain).toBe(true);
    expect(rows.find((r) => r.isCallWall)?.strike).toBe(105);
    expect(rows.find((r) => r.isPutWall)?.strike).toBe(95);

    const byOI = filterAndSortChain(rows, { sortBy: 'callOI', sortDir: 'desc', rangePct: '10' });
    expect(byOI[0].strike).toBe(105);
    expect(byOI.every((r) => Math.abs(r.moneynessPct) <= 10)).toBe(true);

    const highVol = filterAndSortChain(rows, { minVolume: 800 });
    expect(highVol.length).toBe(1);
    expect(highVol[0].strike).toBe(100);
  });
});

describe('strategy-builder payoff & Greeks', () => {
  it('prices bull call spread with bounded max profit/loss and exact breakeven', () => {
    const nowMs = Date.parse('2026-12-23T18:00:00Z');
    const res = evaluateStrategyPayoff(
      [
        { id: 'c1', type: 'call', side: 'buy', qty: 1, strike: 100, expiration: '2027-01-22', premium: 4, iv: 0.25 },
        { id: 'c2', type: 'call', side: 'sell', qty: 1, strike: 110, expiration: '2027-01-22', premium: 1.5, iv: 0.25 },
      ],
      100,
      0.04,
      0,
      { daysPassed: 0, ivShockPts: 0, nowMs },
    );
    expect(res.netDebit).toBeCloseTo(250, 5);
    expect(res.maxLoss).toBeCloseTo(-250, 1);
    expect(res.maxProfit).toBeCloseTo(750, 1);
    expect(res.breakevens.length).toBe(1);
    expect(res.breakevens[0]).toBeCloseTo(102.5, 0);
    expect(res.greeks.delta).toBeGreaterThan(0);
    expect(res.probabilityOfProfit).not.toBeNull();
  });

  it('builds presets and detects unlimited upside profit for long call', () => {
    const { calls, puts } = makeChain();
    const lc = buildPresetLegs('long_call', 100, '2027-01-15', calls, puts, 0.04, 0, Date.parse('2026-12-23T18:00:00Z'));
    expect(lc.length).toBe(1);
    const evalLC = evaluateStrategyPayoff(lc, 100, 0.04, 0, { daysPassed: 0, ivShockPts: 0, nowMs: Date.parse('2026-12-23T18:00:00Z') });
    expect(evalLC.maxProfit).toBeNull();
    expect(evalLC.maxLoss).toBeCloseTo(-lc[0].premium * 100, 1);

    const ic = buildPresetLegs('iron_condor', 100, '2027-01-15', calls, puts);
    expect(ic.length).toBe(4);
  });
});

describe('gex-heatmap Vanna & Charm modes', () => {
  it('computes non-zero finite Vanna and Charm exposure matrices alongside Gamma', () => {
    const { calls, puts } = makeChain();
    const opt: OptionsResponse = {
      symbol: 'TST',
      spot: 100,
      currency: 'USD',
      expirationDates: ['2027-01-15'],
      selectedExpiration: '2027-01-15',
      calls,
      puts,
      chainsByExpiration: { '2027-01-15': { calls, puts } },
      riskFreeRate: 0.04,
      dividendYield: 0,
      provenance: 'LIVE',
      hasOptions: true,
      fetchedAt: '2026-12-23T18:00:00Z',
    };
    const nowMs = Date.parse('2026-12-23T18:00:00Z');
    const gammaM = buildGEXHeatmapMatrix(opt, { metric: 'net', greek: 'gamma', weight: 'oi', rangePct: 'all', nowMs });
    const vannaM = buildGEXHeatmapMatrix(opt, { metric: 'net', greek: 'vanna', weight: 'oi', rangePct: 'all', nowMs });
    const charmM = buildGEXHeatmapMatrix(opt, { metric: 'net', greek: 'charm', weight: 'oi', rangePct: 'all', nowMs });

    expect(gammaM.greek).toBe('gamma');
    expect(vannaM.greek).toBe('vanna');
    expect(charmM.greek).toBe('charm');
    expect(vannaM.hasExposureData).toBe(true);
    expect(charmM.hasExposureData).toBe(true);
    expect(vannaM.totalNetGEX).not.toBe(gammaM.totalNetGEX);
    expect(charmM.totalNetGEX).not.toBe(gammaM.totalNetGEX);
  });
});
